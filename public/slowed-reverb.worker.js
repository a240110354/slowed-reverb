// The edit engine's worker: receives the decoded channels, runs the DSP from
// slowed-reverb.engine.js, encodes, and posts progress, then the finished file
// bytes plus the waveform peaks. A module worker so it can import the MP3
// encoder the same way the page loads its own modules. Web Audio does not
// exist in worker scopes (probed 2026-12), so everything here is plain JS.
import { resampleLinked, stretchPreserved, reverbMix, finalize, encodeWav } from "./slowed-reverb.engine.js";

self.onmessage = async (event) => {
  const job = event.data;
  const { id, chans, sampleRate, speed, pitch, reverb, format } = job;
  try {
    const progress = (stage, value) => self.postMessage({ id, type: "progress", stage, value });

    let slowed;
    if (pitch === "preserved") {
      slowed = stretchPreserved(chans, speed, sampleRate, (v) => progress("stretch", v));
    } else {
      progress("stretch", 0.4);
      slowed = resampleLinked(chans, speed);
      progress("stretch", 1);
    }

    const mixed = reverbMix(slowed, sampleRate, reverb / 100, (v) => progress("reverb", v));
    const { peaks } = finalize(mixed.chans, 220);

    progress("encode", 0);
    let encoded;
    let mime;
    if (format === "mp3") {
      encoded = await encodeMp3(mixed.chans, sampleRate, progress);
      mime = "audio/mpeg";
    } else {
      encoded = encodeWav(mixed.chans, sampleRate);
      mime = "audio/wav";
      progress("encode", 1);
    }

    const duration = mixed.chans[0].length / sampleRate;
    self.postMessage({ id, type: "done", encoded, mime, ext: format, duration, peaks, sampleRate }, [encoded, peaks.buffer]);
  } catch (err) {
    self.postMessage({ id, type: "error", code: "render_failed", message: String((err && err.message) || err) });
  }
};

async function encodeMp3(chans, rate, progress) {
  const { Mp3Encoder } = await import("/vendor/lamejs.js");
  const channels = chans.length;
  const enc = new Mp3Encoder(channels, rate, 192);
  const n = chans[0].length;
  const toInt16 = (f) => {
    const out = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      let s = f[i];
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      out[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return out;
  };
  const left = toInt16(chans[0]);
  const right = channels > 1 ? toInt16(chans[1]) : null;
  const parts = [];
  const block = 1152 * 40;
  for (let i = 0; i < n; i += block) {
    const l = left.subarray(i, Math.min(n, i + block));
    const r = right ? right.subarray(i, Math.min(n, i + block)) : undefined;
    const buf = channels > 1 ? enc.encodeBuffer(l, r) : enc.encodeBuffer(l);
    if (buf && buf.length > 0) parts.push(new Uint8Array(buf));
    progress("encode", Math.min(1, i / n));
  }
  const end = enc.flush();
  if (end && end.length > 0) parts.push(new Uint8Array(end));
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out.buffer;
}

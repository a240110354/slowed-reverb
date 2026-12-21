// Slowed + reverb DSP: pure functions, no imports. Shared by the module worker
// (public/slowed-reverb.worker.js) and the engine checks under checks/.
//
// Pipeline for one edit:
//   1. slow: pitch "linked" resamples the tape (slower AND deeper, vinyl-style);
//      pitch "preserved" time-stretches with WSOLA (slower, same key).
//   2. room: a Freeverb-style comb/allpass reverb around the slowed signal.
//   3. level: peak guard (only ever turns a level DOWN) + waveform peaks.

/** Plain resample: output[i] = input[i * speed] (linear interpolation). */
export function resampleLinked(chans, speed) {
  const inLen = chans[0].length;
  const outLen = Math.max(1, Math.ceil(inLen / speed));
  const out = chans.map(() => new Float32Array(outLen));
  for (let i = 0; i < outLen; i++) {
    const pos = i * speed;
    const j = pos | 0;
    const f = pos - j;
    const a = chans[0][j] || 0;
    const b = chans[0][j + 1] || 0;
    out[0][i] = a + (b - a) * f;
    for (let c = 1; c < chans.length; c++) {
      const a2 = chans[c][j] || 0;
      const b2 = chans[c][j + 1] || 0;
      out[c][i] = a2 + (b2 - a2) * f;
    }
  }
  return out;
}

export function wsolaPlan(inLen, speed, rate) {
  const Hs = Math.max(256, Math.round(0.023 * rate));
  const N = 2 * Hs;
  const Ha = Math.max(1, Math.round(Hs * speed));
  return { N, Ha, Hs, overlap: Hs, outLen: Math.max(1, Math.ceil(inLen / speed)), delta: Math.max(16, Math.round(0.014 * rate)) };
}

/**
 * WSOLA time-stretch: the output lasts input/speed while every frame keeps its
 * own pitch, so the song slows without dropping in key. Each frame after the
 * first searches a small window around its nominal position for the candidate
 * that best matches the overlap already rendered, scored by normalized
 * correlation summed over ALL channels, so the stereo image survives.
 */
export function stretchPreserved(chans, speed, rate, onProgress) {
  const inLen = chans[0].length;
  if (speed === 1) {
    if (onProgress) onProgress(1);
    return chans.map((ch) => ch.slice());
  }
  const { N, Hs, overlap, outLen, delta } = wsolaPlan(inLen, speed, rate);
  const out = chans.map(() => new Float32Array(outLen));

  let k = 0;
  for (let ls = 0; ls < outLen; ls += Hs, k++) {
    const nominal = Math.min(inLen - 1, Math.round(ls * speed));
    let src = Math.max(0, nominal);
    if (k > 0 && inLen > 1) {
      const count = Math.min(overlap, outLen - ls, inLen - nominal);
      const lo = Math.max(0, nominal - delta);
      const hi = Math.min(inLen - count, nominal + delta);
      if (count >= 24 && lo < hi) {
        // Shared reference: the overlap already rendered, all channels back to back.
        const ref = new Float32Array(chans.length * count);
        for (let c = 0; c < chans.length; c++) {
          for (let j = 0; j < count; j++) ref[c * count + j] = out[c][ls + j];
        }
        let refE = 0;
        for (let j = 0; j < ref.length; j++) refE += ref[j] * ref[j];
        const score = (d) => {
          let dot = 0;
          let candE = 0;
          for (let c = 0; c < chans.length; c++) {
            const ch = chans[c];
            const base = c * count;
            for (let j = 0; j < count; j++) {
              const s = ch[d + j];
              dot += ref[base + j] * s;
              candE += s * s;
            }
          }
          return dot / (Math.sqrt(refE * candE) + 1e-12) - 0.005 * Math.abs(d - nominal) / delta;
        };
        let bestScore = -Infinity;
        let bestD = src;
        for (let d = lo; d <= hi; d += 4) {
          const s = score(d);
          if (s > bestScore) {
            bestScore = s;
            bestD = d;
          }
        }
        const fineLo = Math.max(lo, src - 4);
        const fineHi = Math.min(hi, src + 4);
        for (let d = fineLo; d <= fineHi; d++) {
          const s = score(d);
          if (s > bestScore) {
            bestScore = s;
            bestD = d;
          }
        }
        src = bestD;
      }
    }
    const n = Math.min(N, outLen - ls);
    for (let c = 0; c < chans.length; c++) {
      const inCh = chans[c];
      const dst = out[c];
      for (let j = 0; j < n; j++) {
        const sample = inCh[src + j] || 0;
        if (k > 0 && j < overlap) dst[ls + j] += (sample - dst[ls + j]) * (j / overlap);
        else dst[ls + j] = sample;
      }
    }
    if ((k & 63) === 0 && onProgress) onProgress(ls / outLen);
  }

  // A short fade-out on the last frame so the file never ends on a click.
  const fade = Math.min(N, outLen);
  const start = outLen - fade;
  for (let c = 0; c < out.length; c++) {
    const ch = out[c];
    for (let j = 0; j < fade; j++) ch[start + j] *= 1 - j / fade;
  }
  if (onProgress) onProgress(1);
  return out;
}

// Freeverb-style tunings (samples at 44.1 kHz), scaled to the file's rate.
const COMB_TUNINGS = [1116, 1188, 1277, 1356];
const ALLPASS_TUNINGS = [556, 441];

function makeComb(size, feedback, damp) {
  const buf = new Float32Array(Math.max(4, size));
  let idx = 0;
  let store = 0;
  const damp1 = damp;
  const damp2 = 1 - damp;
  return {
    tick(input) {
      const output = buf[idx];
      store = output * damp2 + store * damp1;
      buf[idx] = input + store * feedback;
      idx = idx + 1 === buf.length ? 0 : idx + 1;
      return output;
    },
  };
}

function makeAllpass(size) {
  const buf = new Float32Array(Math.max(4, size));
  let idx = 0;
  return {
    tick(input) {
      const bufout = buf[idx];
      const output = -input + bufout;
      buf[idx] = input + bufout * 0.5;
      idx = idx + 1 === buf.length ? 0 : idx + 1;
      return output;
    },
  };
}

/**
 * Room around the tape: four combs and two allpasses per channel (right
 * channel detuned by the stereo spread), dry signal kept at full level.
 * Returns channels of length main + tail, the tail being the wet decay after
 * the song ends.
 */
export function reverbMix(chans, rate, wet, onProgress) {
  if (wet <= 0) return { chans, tail: 0 };
  const scale = rate / 44100;
  const spread = Math.max(1, Math.round(23 * scale));
  const feedback = 0.78 + 0.07 * wet;
  const damp = 0.28;
  const wetGain = wet * 0.8;
  const mainLen = chans[0].length;
  const tail = Math.round(rate * (1.0 + wet * 1.6));
  const total = mainLen + tail;
  const out = chans.map(() => new Float32Array(total));

  for (let c = 0; c < chans.length; c++) {
    const offs = c === 0 ? 0 : spread;
    const combs = COMB_TUNINGS.map((t) => makeComb(Math.round(t * scale) + offs, feedback, damp));
    const aps = ALLPASS_TUNINGS.map((t) => makeAllpass(Math.round(t * scale) + offs));
    const src = chans[c];
    const dst = out[c];
    for (let i = 0; i < total; i++) {
      const dry = i < mainLen ? src[i] : 0;
      let wetSum = 0;
      for (let k = 0; k < combs.length; k++) wetSum += combs[k].tick(dry);
      wetSum *= 0.25;
      for (let k = 0; k < aps.length; k++) wetSum = aps[k].tick(wetSum);
      dst[i] = dry + wetSum * wetGain;
    }
    if (onProgress) onProgress((c + 1) / chans.length);
  }
  return { chans: out, tail };
}

/** Peak guard (down only) + waveform peaks for the player's drawing. */
export function finalize(chans, buckets) {
  let peak = 0;
  for (let c = 0; c < chans.length; c++) {
    const ch = chans[c];
    for (let i = 0; i < ch.length; i++) {
      const a = ch[i] < 0 ? -ch[i] : ch[i];
      if (a > peak) peak = a;
    }
  }
  const gain = peak > 0.985 ? 0.95 / peak : 1;
  if (gain !== 1) {
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c];
      for (let i = 0; i < ch.length; i++) ch[i] *= gain;
    }
  }
  const count = chans[0].length;
  const peaks = new Float32Array(buckets);
  const per = Math.max(1, Math.floor(count / buckets));
  for (let b = 0; b < buckets; b++) {
    let m = 0;
    const start = b * per;
    const end = Math.min(count, start + per);
    if (start >= end) {
      peaks[b] = 0;
      continue;
    }
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c];
      for (let i = start; i < end; i++) {
        const a = ch[i] < 0 ? -ch[i] : ch[i];
        if (a > m) m = a;
      }
    }
    peaks[b] = m;
  }
  return { peak: peak * gain, gain, peaks };
}

/** 16-bit PCM WAV around the finished channels. */
export function encodeWav(chans, rate) {
  const n = chans[0].length;
  const count = chans.length;
  const bytes = 44 + n * count * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const w = (o, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, bytes - 8, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, count, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * count * 2, true);
  v.setUint16(32, count * 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, n * count * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < count; c++) {
      let s = chans[c][i];
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      v.setInt16(o, s < 0 ? s * 32768 : s * 32767, true);
      o += 2;
    }
  }
  return ab;
}

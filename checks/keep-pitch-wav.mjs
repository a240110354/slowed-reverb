// Keep Pitch regression check: drives the real worker (public/slowed-reverb.worker.js)
// against the patched engine and verifies the WAV render end to end.
import assert from "node:assert/strict";

// --- stub the worker's globalThis.self, capturing its postMessage ------------
const posted = [];
globalThis.self = {
  onmessage: null,
  postMessage: (msg) => posted.push(msg),
};

const { stretchPreserved } = await import("../public/slowed-reverb.engine.js");
await import("../public/slowed-reverb.worker.js");

const SR = 44100;
const N = 2 * SR; // 2 s

// Stereo 440 Hz -> 660 Hz signal; the right channel is the inverted left, so
// L+R cancels to (near) silence.
function makeSignal() {
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const f = i < N / 2 ? 440 : 660;
    L[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / SR);
    R[i] = -L[i];
  }
  return [L, R];
}

function render(chans, { speed = 1, reverb = 0 } = {}) {
  posted.length = 0;
  globalThis.self.onmessage({
    data: { id: "t", chans, sampleRate: SR, speed, pitch: "preserved", reverb, format: "wav" },
  });
  const done = posted.find((m) => m.type === "done");
  assert.ok(done, "worker posted done");
  return done;
}

function parseWav(buf) {
  const dv = new DataView(buf);
  const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  const channels = dv.getUint16(22, true);
  const dataLen = dv.getUint32(40, true);
  const frames = dataLen / (channels * 2);
  const chans = [];
  for (let c = 0; c < channels; c++) {
    const ch = new Float32Array(frames);
    for (let i = 0; i < frames; i++) ch[i] = dv.getInt16(44 + (i * channels + c) * 2, true) / 32768;
    chans.push(ch);
  }
  return { riff: tag(0), wave: tag(8), channels, frames, chans };
}

function zeroCrossFreq(ch, from, to) {
  let crossings = 0;
  for (let i = from + 1; i < to; i++) {
    if (ch[i - 1] < 0 !== ch[i] < 0) crossings++;
  }
  return crossings / 2 / ((to - from) / SR);
}

const chans = makeSignal();

// --- 7 speeds: RIFF/WAVE headers, stereo, exact duration, pitch -------------
for (const speed of [0.5, 0.65, 0.75, 0.85, 0.95, 1, 1.2]) {
  const wav = parseWav(render(chans, { speed }).encoded);
  assert.equal(wav.riff, "RIFF", `RIFF header at speed ${speed}`);
  assert.equal(wav.wave, "WAVE", `WAVE header at speed ${speed}`);
  assert.equal(wav.channels, 2, `stereo at speed ${speed}`);
  const wantFrames = Math.ceil(N / speed);
  assert.equal(wav.frames, wantFrames, `duration at speed ${speed}: ${wav.frames} vs ${wantFrames}`);
  // Zero-crossing frequency at four windows of the output.
  for (const frac of [0.15, 0.35, 0.65, 0.85]) {
    // Wide window (~15% of output) so zero-crossing quantization error
    // (~1/(2*windowDur)) stays well under the 3 Hz tolerance at every speed.
    // Worst-case edge: frac 0.85, speed 1.2 -> input sample 0.925*N < N/2*2,
    // so the window never straddles the 440/660 boundary.
    const span = Math.max(1024, Math.round(0.15 * wav.frames));
    const from = Math.max(1, Math.round(frac * wav.frames - span / 2));
    const to = Math.min(wav.frames, Math.round(frac * wav.frames + span / 2));
    // The window's centre in output maps to frac*speed in input time.
    const inputSample = frac * wav.frames * speed;
    const want = inputSample < N / 2 ? 440 : 660;
    const got = zeroCrossFreq(wav.chans[0], from, to);
    assert.ok(
      Math.abs(got - want) <= 3,
      `pitch at speed ${speed}, window ${frac}: ${got.toFixed(2)} Hz vs ${want} Hz`,
    );
  }
}

// --- L+R cancellation ---------------------------------------------------------
{
  const wav = parseWav(render(chans, { speed: 1 }).encoded);
  let sum = 0;
  let ref = 0;
  for (let i = 0; i < wav.frames; i++) {
    sum += wav.chans[0][i] + wav.chans[1][i];
    ref += Math.abs(wav.chans[0][i]);
  }
  // 16-bit PCM rounds L and -L to independent LSBs, so a perfect cancel still
  // leaves ~1 LSB per sample: |sum|/ref ~ 3e-5 is quantization, not a bug.
  assert.ok(Math.abs(sum) / ref < 5e-5, `L+R cancels: |sum|/|L| = ${(Math.abs(sum) / ref).toExponential(2)}`);
}

// --- reverb-30 tail: longer than dry, and the tail is nonzero -----------------
{
  const dryFrames = Math.ceil(N / 1);
  const wet = parseWav(render(chans, { speed: 1, reverb: 30 }).encoded);
  assert.ok(wet.frames > dryFrames, `reverb-30 tail longer than dry: ${wet.frames} vs ${dryFrames}`);
  let tailEnergy = 0;
  for (let i = dryFrames; i < wet.frames; i++) tailEnergy += Math.abs(wet.chans[0][i]);
  assert.ok(tailEnergy > 0, `reverb tail nonzero: ${tailEnergy}`);
}

// --- stretchPreserved identity at speed 1 (deepEqual) -------------------------
{
  const prog = [];
  const out = stretchPreserved(chans, 1, SR, (v) => prog.push(v));
  assert.deepStrictEqual(out, chans, "stretchPreserved identity at speed 1");
  assert.equal(prog[prog.length - 1], 1, "identity progress ends at 1");
}

// --- 90 silence/edge cases: 3 rates x 6 sizes x 5 speeds ----------------------
const sizes = (sr) => [1, 2, 17, 1000, Math.floor(sr / 2), sr];
let edge = 0;
for (const rate of [8000, 44100, 48000]) {
  for (const size of sizes(rate)) {
    for (const speed of [0.5, 0.75, 0.95, 1, 1.2]) {
      edge++;
      const silent = [new Float32Array(size), new Float32Array(size)];
      const prog = [];
      const out = stretchPreserved(silent, speed, rate, (v) => prog.push(v));
      const wantFrames = Math.max(1, Math.ceil(size / speed));
      assert.equal(out[0].length, wantFrames, `exact length ${rate}/${size}/${speed}`);
      for (const ch of out) {
        for (const s of ch) assert.equal(s, 0, `zeros ${rate}/${size}/${speed}`);
      }
      for (let i = 1; i < prog.length; i++) {
        assert.ok(prog[i] >= prog[i - 1], `progress monotonic ${rate}/${size}/${speed}`);
      }
      assert.equal(prog[prog.length - 1], 1, `progress ends at 1 ${rate}/${size}/${speed}`);
    }
  }
}
assert.equal(edge, 90, `edge case count: ${edge}`);

console.log("PASS WAV worker: 7 speeds, pitch, stereo, duration, reverb tail; 90 silence/edge cases.");

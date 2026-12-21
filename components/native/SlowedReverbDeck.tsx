"use client";
// The slowed + reverb deck: the site's whole product on the first screen.
// Decode happens in the page (Web Audio is main-thread only); the DSP runs in
// a module worker (public/slowed-reverb.worker.js); nothing ever uploads.
import { useCallback, useEffect, useRef, useState } from "react";
import { Dropzone, Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { track } from "@/lib/shipsite-events";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Phase = "idle" | "decoding" | "ready" | "working" | "done" | "error";
type Stage = "decode" | "stretch" | "reverb" | "encode";
type ErrorCode = "decode_failed" | "empty_file" | "too_large" | "render_failed";

type ResultState = {
  url: string;
  filename: string;
  mime: string;
  ext: "wav" | "mp3";
  bytes: number;
  duration: number;
  peaks: Float32Array;
  speed: number;
  reverb: number;
  pitch: "linked" | "preserved";
  format: "wav" | "mp3";
};

const MAX_INPUT_BYTES = 300 * 1024 * 1024;
const PEAK_BUCKETS = 220;

function speedText(v: number) {
  return v.toFixed(2).replace(/(\.\d)0$/, "$1");
}

function clock(totalSeconds: number) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const s = Math.floor(totalSeconds);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function sizeText(bytes: number) {
  return bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function drawWave(canvas: HTMLCanvasElement, peaks: Float32Array | null, progress: number, playing: boolean) {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (!peaks || peaks.length === 0) return;
  const count = peaks.length;
  const gap = Math.max(1, Math.round(width / count / 5));
  const barWidth = Math.max(1, width / count - gap);
  const styles = getComputedStyle(canvas);
  const rest = styles.getPropertyValue("--wave-rest").trim() || "#cbc0b1";
const live = styles.getPropertyValue("--accent").trim() || "#c2761f";
  let max = 0.01;
  for (let i = 0; i < count; i++) if (peaks[i] > max) max = peaks[i];
  for (let i = 0; i < count; i++) {
    const h = Math.max(2, Math.round((peaks[i] / max) * (height - 8)));
    const x = Math.round(i * (width / count));
    ctx.fillStyle = i / count <= progress && progress > 0 ? live : rest;
    ctx.fillRect(x, Math.round((height - h) / 2), barWidth, h);
  }
  void playing;
}

export function SlowedReverbDeck({ strings: t }: { strings: UiStrings }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<ErrorCode | null>(null);
  const [fileMeta, setFileMeta] = useState<{ name: string; bytes: number; duration: number } | null>(null);
  const [speed, setSpeed] = useState(0.85);
  const [pitch, setPitch] = useState<"linked" | "preserved">("linked");
  const [reverb, setReverb] = useState(30);
  const [format, setFormat] = useState<"wav" | "mp3">("wav");
  const [stage, setStage] = useState<Stage>("decode");
  const [pct, setPct] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [playingOriginal, setPlayingOriginal] = useState(false);
  const [playingEdit, setPlayingEdit] = useState(false);
  const [editTime, setEditTime] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  // Realtime preview: a live Web Audio graph (buffer source → dry + convolver
  // wet → destination) that the sliders drive while it plays.
  const [playingLive, setPlayingLive] = useState(false);
  const [liveTime, setLiveTime] = useState(0);
  const liveSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const liveWetRef = useRef<GainNode | null>(null);
  const liveRafRef = useRef(0);
  const liveAnchorRef = useRef<{ at: number; offset: number } | null>(null);
  const liveTimeRef = useRef(0);
  const impulseRef = useRef<AudioBuffer | null>(null);
  const prevSpeedRef = useRef(speed);
  const prevReverbRef = useRef(reverb);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const jobRef = useRef(0);
  const originalUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const originalAudioRef = useRef<HTMLAudioElement | null>(null);
  const editAudioRef = useRef<HTMLAudioElement | null>(null);
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const resultBoxRef = useRef<HTMLDivElement | null>(null);

  const dataState = phase === "working" || phase === "decoding" ? "working" : phase === "done" ? "success" : phase === "error" ? "error" : "idle";
  const hasFile = phase !== "idle" && phase !== "decoding" && fileMeta !== null;
  const busy = phase === "working" || phase === "decoding";
  // The rendered result matches the settings it was made with; any changed
  // control (also after a render) makes it stale until Apply runs again.
  const stale = result !== null && (speed !== result.speed || reverb !== result.reverb || pitch !== result.pitch || format !== result.format);

  const stopWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  const clearResult = useCallback(() => {
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setResult(null);
    setPlayingEdit(false);
    setEditTime(0);
  }, []);

  useEffect(() => () => {
    stopLive();
    stopWorker();
    if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
  }, [stopWorker]);

  // Keep the waveform honest with the element's size and the play position.
  useEffect(() => {
    const canvas = waveRef.current;
    if (!canvas || !result) return;
    const draw = () => drawWave(canvas, result.peaks, result.duration > 0 ? editTime / result.duration : 0, playingEdit);
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [result, editTime, playingEdit]);

  const stageText =
    stage === "decode" ? t.stageDecode
    : stage === "stretch" ? t.stageStretch
    : stage === "reverb" ? t.stageReverb
    : t.stageEncode;

  const stopLive = useCallback(() => {
    if (liveRafRef.current) cancelAnimationFrame(liveRafRef.current);
    liveRafRef.current = 0;
    const src = liveSrcRef.current;
    if (src) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    liveSrcRef.current = null;
    liveWetRef.current = null;
    liveAnchorRef.current = null;
    setPlayingLive(false);
  }, []);

  const loadFile = useCallback(
    async (file: File) => {
      stopWorker();
      clearResult();
      setError(null);
      setPlayingOriginal(false);
      stopLive();
      setFileMeta(null);
      bufferRef.current = null;
      if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = URL.createObjectURL(file);
      if (file.size > MAX_INPUT_BYTES) {
        setFileMeta({ name: file.name, bytes: file.size, duration: 0 });
        setError("too_large");
        setPhase("error");
        return;
      }
      setPhase("decoding");
      setStage("decode");
      setPct(0);
      try {
        if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
        const bytes = await file.arrayBuffer();
        const buffer = await audioCtxRef.current.decodeAudioData(bytes);
        if (!buffer || buffer.length === 0) {
          setError("empty_file");
          setPhase("error");
          return;
        }
        bufferRef.current = buffer;
        setFileMeta({ name: file.name, bytes: file.size, duration: buffer.duration });
        setPhase("ready");
      } catch {
        setError("decode_failed");
        setPhase("error");
      }
    },
    [clearResult, stopWorker, stopLive],
  );

  const runJob = useCallback(
    (buffer: AudioBuffer) => {
      const job = ++jobRef.current;
      const channels = Math.min(2, buffer.numberOfChannels);
      const chans: Float32Array[] = [];
      for (let c = 0; c < channels; c++) chans.push(new Float32Array(buffer.getChannelData(c)));
      const worker = new Worker("/slowed-reverb.worker.js", { type: "module" });
      workerRef.current = worker;
      worker.onmessage = (event) => {
        const msg = event.data;
        if (msg.id !== job) return;
        if (msg.type === "progress") {
          setStage(msg.stage);
          const share = msg.stage === "stretch" ? msg.value * 0.6 : msg.stage === "reverb" ? 0.6 + msg.value * 0.15 : 0.75 + msg.value * 0.25;
          setPct(Math.round(share * 100));
          return;
        }
        if (msg.type === "error") {
          stopWorker();
          setError("render_failed");
          setPhase("error");
          return;
        }
        if (msg.type === "done") {
          stopWorker();
          if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
          const blob = new Blob([msg.encoded], { type: msg.mime });
          const url = URL.createObjectURL(blob);
          resultUrlRef.current = url;
          const base = (fileMeta?.name ?? "song").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "").trim() || "song";
          setResult({
            url,
            filename: `${base}-slowed-reverb.${msg.ext}`,
            mime: msg.mime,
            ext: msg.ext === "mp3" ? "mp3" : "wav",
            bytes: blob.size,
            duration: msg.duration,
            peaks: new Float32Array(msg.peaks),
            speed,
            reverb,
            pitch,
            format,
          });
          setPct(100);
          setPhase("done");
          window.setTimeout(() => resultBoxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
        }
      };
      worker.onerror = () => {
        stopWorker();
        setError("render_failed");
        setPhase("error");
      };
      setStage("stretch");
      setPct(0);
      worker.postMessage({ id: job, chans, sampleRate: buffer.sampleRate, speed, pitch, reverb, format });
    },
    [fileMeta?.name, format, pitch, reverb, speed, stopWorker],
  );

  const apply = useCallback(() => {
    if (busy) return;
    const buffer = bufferRef.current;
    if (!buffer) {
      fileRef.current?.focus();
      return;
    }
    clearResult();
    setError(null);
    setPhase("working");
    setStage("stretch");
    setPct(0);
    runJob(buffer);
  }, [busy, clearResult, runJob]);

  const reset = useCallback(() => {
    stopWorker();
    clearResult();
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    bufferRef.current = null;
    setFileMeta(null);
    setError(null);
    setPlayingOriginal(false);
    stopLive();
    liveTimeRef.current = 0;
    setLiveTime(0);
    if (fileRef.current) fileRef.current.value = "";
    setPhase("idle");
  }, [clearResult, stopWorker]);

  const toggleOriginal = useCallback(() => {
    const audio = originalAudioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audioCtxRef.current?.resume();
      void audio.play();
    } else {
      audio.pause();
    }
  }, []);

  const toggleEdit = useCallback(() => {
    const audio = editAudioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audioCtxRef.current?.resume();
      void audio.play();
    } else {
      audio.pause();
    }
  }, []);

  const impulse = useCallback((ctx: AudioContext) => {
    if (impulseRef.current) return impulseRef.current;
    const rate = ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * 1.8));
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
    }
    impulseRef.current = buf;
    return buf;
  }, []);

  const startLive = useCallback(
    (from: number) => {
      const buffer = bufferRef.current;
      const ctx = audioCtxRef.current;
      if (!buffer || !ctx) return;
      stopLive();
      void ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const dry = ctx.createGain();
      dry.gain.value = 1;
      const wet = ctx.createGain();
      wet.gain.value = (reverb / 100) * 0.9;
      const conv = ctx.createConvolver();
      conv.buffer = impulse(ctx);
      src.connect(dry);
      dry.connect(ctx.destination);
      src.connect(conv);
      conv.connect(wet);
      wet.connect(ctx.destination);
      src.playbackRate.value = speed;
      const maxOut = Math.max(0, buffer.duration / speed);
      const offset = Math.min(Math.max(0, from), Math.max(0, maxOut - 0.05));
      src.start(0, offset * speed);
      src.onended = () => {
        if (liveSrcRef.current === src) {
          stopLive();
          liveTimeRef.current = 0;
          setLiveTime(0);
        }
      };
      liveSrcRef.current = src;
      liveWetRef.current = wet;
      liveAnchorRef.current = { at: ctx.currentTime, offset };
      setPlayingLive(true);
      const tick = () => {
        const anchor = liveAnchorRef.current;
        const c = audioCtxRef.current;
        const b = bufferRef.current;
        if (anchor && c && b) {
          const pos = Math.min(anchor.offset + (c.currentTime - anchor.at) * prevSpeedRef.current, b.duration / prevSpeedRef.current);
          liveTimeRef.current = pos;
          setLiveTime(pos);
        }
        liveRafRef.current = requestAnimationFrame(tick);
      };
      liveRafRef.current = requestAnimationFrame(tick);
    },
    [impulse, reverb, speed, stopLive],
  );

  const toggleLive = useCallback(() => {
    if (playingLive) {
      const anchor = liveAnchorRef.current;
      const ctx = audioCtxRef.current;
      const pos = anchor && ctx ? anchor.offset + (ctx.currentTime - anchor.at) * prevSpeedRef.current : liveTimeRef.current;
      stopLive();
      liveTimeRef.current = pos;
      setLiveTime(pos);
    } else {
      startLive(liveTimeRef.current);
    }
  }, [playingLive, startLive, stopLive]);

  const seekLive = useCallback(
    (next: number) => {
      liveTimeRef.current = next;
      setLiveTime(next);
      if (playingLive) startLive(next);
    },
    [playingLive, startLive],
  );

  // While the live preview plays, dragging the sliders retunes the running
  // graph directly: playbackRate for speed, the wet gain for reverb. No
  // re-render of the file, no button press.
  useEffect(() => {
    const prev = prevSpeedRef.current;
    prevSpeedRef.current = speed;
    const src = liveSrcRef.current;
    const ctx = audioCtxRef.current;
    const anchor = liveAnchorRef.current;
    if (!src || !ctx || !anchor || prev === speed) return;
    const pos = anchor.offset + (ctx.currentTime - anchor.at) * prev;
    src.playbackRate.value = speed;
    liveAnchorRef.current = { at: ctx.currentTime, offset: pos };
  }, [speed]);

  useEffect(() => {
    const prev = prevReverbRef.current;
    prevReverbRef.current = reverb;
    const wet = liveWetRef.current;
    if (prev === reverb) return;
    if (wet) wet.gain.value = (reverb / 100) * 0.9;
  }, [reverb]);


  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const file = event.dataTransfer.files?.[0];
      if (file) void loadFile(file);
    },
    [loadFile],
  );

  const labelValue = (suffix: string, v: number) => `${suffix === "%" ? Math.round(v) : speedText(v)}${suffix}`;

  const deck = (
    <div className={hasFile ? "sr-deck" : "sr-deck sr-no-file"}>
      {hasFile && fileMeta ? (
        <div className="sr-file-row">
          <div className="sr-file-meta">
            <strong className="sr-file-name">{fileMeta.name}</strong>
            <span className="ss-small sr-file-sub">
              {t.originalLabel} · {clock(fileMeta.duration)} · {sizeText(fileMeta.bytes)}
            </span>
          </div>
          <div className="sr-file-actions">
            <button type="button" className="ss-secondary sr-mini-play" onClick={toggleOriginal} aria-label={playingOriginal ? t.pauseOriginal : t.playOriginal}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                {playingOriginal ? <g><rect x="2" y="2" width="3.5" height="10" rx="1" /><rect x="8.5" y="2" width="3.5" height="10" rx="1" /></g> : <path d="M3.5 2.2v9.6a.6.6 0 0 0 .92.51l7.2-4.8a.6.6 0 0 0 0-1.02l-7.2-4.8a.6.6 0 0 0-.92.51Z" />}
              </svg>
              <span>{playingOriginal ? t.pauseOriginal : t.playOriginal}</span>
            </button>
            <label className="ss-file ss-secondary sr-change">
              <span>{t.changeFile}</span>
              <input ref={fileRef} type="file" data-tool-input="audio" accept=".mp3,.wav,.flac,.ogg,.aac,audio/*" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); }} />
            </label>
          </div>
        </div>
      ) : null}

      {hasFile && phase !== "error" ? (
        <div className="sr-live" data-live-preview>
          <div className="sr-live-head">
            <button type="button" className="ss-secondary sr-play" onClick={toggleLive} aria-label={playingLive ? t.livePause : t.livePlay}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                {playingLive ? <g><rect x="2.5" y="2.5" width="4" height="11" rx="1" /><rect x="9.5" y="2.5" width="4" height="11" rx="1" /></g> : <path d="M4 2.7v10.6a.7.7 0 0 0 1.07.6l8.2-5.3a.7.7 0 0 0 0-1.2l-8.2-5.3A.7.7 0 0 0 4 2.7Z" />}
              </svg>
              <span>{playingLive ? t.livePause : t.livePlay}</span>
            </button>
            <strong className="sr-live-title">{t.liveLabel}</strong>
          </div>
          <div className="sr-transport">
            <span className="sr-time">{clock(liveTime)}</span>
            <input
              className="sr-seek"
              type="range"
              min={0}
              max={Math.max(0.1, fileMeta ? fileMeta.duration / speed : 0.1)}
              step={0.1}
              value={Math.min(liveTime, Math.max(0.1, fileMeta ? fileMeta.duration / speed : 0.1))}
              aria-label={t.liveSeekLabel}
              onChange={(e) => seekLive(Number(e.target.value))}
            />
            <span className="sr-time">{clock(fileMeta ? fileMeta.duration / speed : 0)}</span>
          </div>
          {pitch === "preserved" ? <p className="ss-hint sr-live-hint">{t.livePitchHint}</p> : null}
        </div>
      ) : null}

      <div
        className="sr-drop-wrap"
        onDragOver={(e: React.DragEvent) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        {hasFile ? null : (
          <Dropzone
            over={dragOver}
            file={<input ref={fileRef} type="file" data-tool-input="audio" accept=".mp3,.wav,.flac,.ogg,.aac,audio/*" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); }} />}
            choose={t.chooseFile}
          >
            <span className="sr-drop-icon" aria-hidden="true">
              <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 20V6m0 0-5 5m5-5 5 5" />
                <path d="M5 18v4.5A2.5 2.5 0 0 0 7.5 25h15a2.5 2.5 0 0 0 2.5-2.5V18" />
              </svg>
            </span>
            <strong className="sr-drop-title">{t.dropTitle}</strong>
            <span className="ss-small sr-drop-hint">{t.dropHint}</span>
          </Dropzone>
        )}
      </div>

      {error && !busy ? (
        <div className="sr-error" role="alert">
          <strong>
            {error === "decode_failed" ? t.errorDecodeTitle
            : error === "empty_file" ? t.errorEmptyTitle
            : error === "too_large" ? t.errorTooLargeTitle
            : t.errorRenderTitle}
          </strong>
          <p>
            {error === "decode_failed" ? t.errorDecodeBody
            : error === "empty_file" ? t.errorEmptyBody
            : error === "too_large" ? t.errorTooLargeBody
            : t.errorRenderBody}
          </p>
          {error === "render_failed" ? (
            <button type="button" className="ss-secondary" onClick={apply}>{t.retry}</button>
          ) : (
            <button type="button" className="ss-secondary" onClick={reset}>{t.reset}</button>
          )}
        </div>
      ) : null}

      <Fields className="sr-main-controls">
        <Field label={t.speedLabel} htmlFor="sr-speed" value={`${labelValue("×", speed)}`}>
          <input id="sr-speed" type="range" data-tool-input="speed" min={0.5} max={2} step={0.01} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
        </Field>
        <Field label={t.reverbLabel} htmlFor="sr-reverb" value={`${labelValue("%", reverb)}`}>
          <input id="sr-reverb" type="range" data-tool-input="reverb" min={0} max={100} step={5} value={reverb} onChange={(e) => setReverb(Number(e.target.value))} />
        </Field>
      </Fields>

      <details className="ss-tool-more sr-fine">
        <summary>{t.fineTuneLabel}</summary>
        <Fields>
          <Field label={t.pitchLabel} htmlFor="sr-pitch">
            <select id="sr-pitch" data-tool-input="pitch" value={pitch} onChange={(e) => setPitch(e.target.value === "preserved" ? "preserved" : "linked")}>
              <option value="linked">{t.pitchLinked}</option>
              <option value="preserved">{t.pitchPreserved}</option>
            </select>
          </Field>
        </Fields>
      </details>

      <div className="capability-actions">
        <PrimaryAction
          className="primary"
          data-jtbd-action="apply"
          aria-disabled={!hasFile || busy}
          hint={hasFile ? undefined : t.applyWaiting}
          onClick={apply}
        >
          {busy ? t.working : stale ? t.applyAgain : t.applyReady}
        </PrimaryAction>
      </div>

      <div data-tool-output ref={resultBoxRef}>
        {busy ? (
          <div className="sr-progress">
            <div className="sr-reels" aria-hidden="true">
              <svg className="ss-reel" width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="11" fill="none" stroke="var(--quiet)" strokeWidth="1.6" /><circle cx="13" cy="13" r="2.4" fill="var(--quiet)" /><path d="M13 3.5v6.4M13 16.1v6.4M3.5 13h6.4M16.1 13h6.4" stroke="var(--quiet)" strokeWidth="1.6" /></svg>
              <svg className="ss-reel" width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="11" fill="none" stroke="var(--quiet)" strokeWidth="1.6" /><circle cx="13" cy="13" r="2.4" fill="var(--quiet)" /><path d="M13 3.5v6.4M13 16.1v6.4M3.5 13h6.4M16.1 13h6.4" stroke="var(--quiet)" strokeWidth="1.6" /></svg>
            </div>
            <progress max={100} value={phase === "decoding" ? undefined : pct} />
            <p className="sr-stage">
              {stageText}
              {phase !== "decoding" ? <span className="sr-pct"> {pct}%</span> : null}
            </p>
            {phase === "working" ? (
              <button type="button" className="sr-quiet-link" onClick={() => { stopWorker(); setPhase("ready"); setPct(0); }}>{t.cancel}</button>
            ) : null}
          </div>
        ) : null}

        {phase === "done" && result ? (
          <div className="sr-result">
            <p className="sr-stretch" data-stretch-label>
              {formatMessage(t.stretchLabel, { speed: speedText(result.speed) })}
              <span className="sr-stretch-meta"> · {formatMessage(t.resultMeta, { duration: clock(result.duration), speed: `${speedText(result.speed)}×`, reverb: `${Math.round(result.reverb)}%`, size: sizeText(result.bytes) })}</span>
            </p>
            <canvas ref={waveRef} className="sr-wave" width={1000} height={76} aria-hidden="true" />
            <div className="sr-transport">
              <button type="button" className="ss-secondary sr-play" onClick={toggleEdit} aria-label={playingEdit ? t.pause : t.play}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                  {playingEdit ? <g><rect x="2.5" y="2.5" width="4" height="11" rx="1" /><rect x="9.5" y="2.5" width="4" height="11" rx="1" /></g> : <path d="M4 2.7v10.6a.7.7 0 0 0 1.07.6l8.2-5.3a.7.7 0 0 0 0-1.2l-8.2-5.3A.7.7 0 0 0 4 2.7Z" />}
                </svg>
                <span>{playingEdit ? t.pause : t.play}</span>
              </button>
              <span className="sr-time">{clock(editTime)}</span>
              <input
                className="sr-seek"
                type="range"
                min={0}
                max={Math.max(0.1, result.duration)}
                step={0.1}
                value={Math.min(editTime, result.duration)}
                aria-label={t.seekLabel}
                onChange={(e) => {
                  const audio = editAudioRef.current;
                  const next = Number(e.target.value);
                  setEditTime(next);
                  if (audio) audio.currentTime = next;
                }}
              />
              <span className="sr-time">{clock(result.duration)}</span>
            </div>
            <div className="sr-result-actions">
              <a className={stale ? "ss-secondary sr-download sr-download-stale" : "ss-secondary sr-download"} href={result.url} download={result.filename} aria-disabled={stale || undefined} data-shipsite-export={result.ext} onClick={(e) => { if (stale) { e.preventDefault(); return; } track("export", { format: result.ext }); }}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3v8m0 0-3-3m3 3 3-3M3 13h10" />
                </svg>
                <span>{result.ext === "mp3" ? t.downloadMp3 : t.downloadWav}</span>
              </a>
            </div>
            {stale ? <p className="ss-hint sr-stale-hint" role="status">{t.staleHint}</p> : null}
            <audio
              ref={editAudioRef}
              src={result.url}
              preload="auto"
              onPlay={() => setPlayingEdit(true)}
              onPause={() => setPlayingEdit(false)}
              onEnded={() => { setPlayingEdit(false); setEditTime(0); }}
              onTimeUpdate={(e) => setEditTime(e.currentTarget.currentTime)}
            />
          </div>
        ) : null}
      </div>

      {result && result.ext === "mp3" ? null : null}
    </div>
  );

  return (
    <div data-tool="slowed-reverb-maker" data-capability="slowed-reverb-maker" data-operation="tool-spec" data-state={dataState} data-task-reason={phase === "error" ? error : undefined}>
      <ToolFrame id="slowed-reverb" label={t.deckName} state={dataState} error={phase === "error" ? error ?? undefined : undefined} options={<Fields><Field label={t.formatLabel} htmlFor="sr-format"><select id="sr-format" data-tool-input="format" value={format} onChange={(e) => setFormat(e.target.value === "mp3" ? "mp3" : "wav")}><option value="wav">WAV</option><option value="mp3">MP3</option></select></Field><p className="ss-small sr-mp3-note">{t.mp3Note}</p></Fields>} optionsLabel={t.moreOptions}>
        {deck}
      </ToolFrame>
      <audio ref={originalAudioRef} src={originalUrlRef.current ?? undefined} preload="none" onPlay={() => setPlayingOriginal(true)} onPause={() => setPlayingOriginal(false)} onEnded={() => setPlayingOriginal(false)} />
    </div>
  );
}

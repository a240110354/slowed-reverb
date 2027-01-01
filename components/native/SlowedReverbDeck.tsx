"use client";
// The slowed + reverb deck: the site's whole product on the first screen.
// Decode happens in the page (Web Audio is main-thread only); the DSP runs in
// a module worker (public/slowed-reverb.worker.js); nothing ever uploads.
import { useCallback, useEffect, useRef, useState } from "react";
import { Dropzone, Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { track } from "@/lib/shipsite-events";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { useEntitlement } from "@/components/AccountArea";
import { presetSaveDecision, scopeKeyForAccount } from "@/lib/capabilities";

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

// Saved presets: the current slider settings under a name. Capped by the
// trusted entitlement (3 free, 30 with the Pro buyout) and stored per scope
// (one per signed-in account email, one device scope otherwise) so accounts
// never read each other's presets and a plan change deletes nothing.
type SavedPreset = {
  id: string;
  name: string;
  speed: number;
  pitch: "linked" | "preserved";
  reverb: number;
  format: "wav" | "mp3";
};

const PRESETS_KEY_PREFIX = "sr-presets:";

function sanitizePreset(value: unknown): SavedPreset | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" && /^[\w.-]{1,64}$/.test(raw.id) ? raw.id : null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "";
  const speed = Number(raw.speed);
  const reverb = Number(raw.reverb);
  const pitch = raw.pitch === "preserved" ? "preserved" : raw.pitch === "linked" ? "linked" : null;
  const format = raw.format === "mp3" ? "mp3" : raw.format === "wav" ? "wav" : null;
  if (!id || !name || !Number.isFinite(speed) || speed < 0.5 || speed > 1 ||
      !Number.isFinite(reverb) || reverb < 0 || reverb > 100 || !pitch || !format) return null;
  return { id, name, speed, pitch, reverb, format };
}

function readStoredPresets(scope: string): SavedPreset[] {
  try {
    const stored = window.localStorage.getItem(PRESETS_KEY_PREFIX + scope);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: SavedPreset[] = [];
    for (const item of parsed.slice(0, 60)) {
      const preset = sanitizePreset(item);
      if (preset && !seen.has(preset.id)) {
        seen.add(preset.id);
        list.push(preset);
      }
    }
    return list;
  } catch {
    return [];
  }
}

function writeStoredPresets(scope: string, list: SavedPreset[]): void {
  try {
    window.localStorage.setItem(PRESETS_KEY_PREFIX + scope, JSON.stringify(list.slice(0, 60)));
  } catch { /* storage unavailable */ }
}

function presetId(): string {
  return "p_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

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
  const { account, entitlement, confirmation, retryConfirmation } = useEntitlement();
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
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [presetNote, setPresetNote] = useState("");
  const [batch, setBatch] = useState<{ index: number; total: number; failed: number } | null>(null);
  const [batchNote, setBatchNote] = useState("");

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
  const presetNameRef = useRef<HTMLInputElement | null>(null);
  const presetScopeRef = useRef<string>("");
  const batchQueueRef = useRef<File[]>([]);
  const batchActiveRef = useRef(false);
  const batchRef = useRef<{ index: number; total: number; failed: number } | null>(null);
  const advanceRef = useRef<() => void>(() => {});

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

  const loadFile = useCallback(
    async (file: File) => {
      stopWorker();
      clearResult();
      setError(null);
      setPlayingOriginal(false);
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
    [clearResult, stopWorker],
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
          // Batch export: hand the finished file to the visitor, then let the
          // queued files continue with the same settings run.
          if (batchActiveRef.current) {
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `${base}-slowed-reverb.${msg.ext}`;
            track("export", { format: msg.ext === "mp3" ? "mp3" : "wav", batch: true });
            window.setTimeout(() => {
              anchor.click();
              advanceRef.current();
            }, 400);
          }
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

  // Saved presets: the current settings under a name, capped by the trusted
  // entitlement (3 free, 30 with the Pro buyout). Storage is scoped per
  // signed-in account (the device for everyone else), and a plan change never
  // deletes saved presets — it only gates new saves.
  const presetScope = scopeKeyForAccount(account.status === "signed-in" ? account.user : null);
  useEffect(() => {
    if (presetScopeRef.current === presetScope) return;
    presetScopeRef.current = presetScope;
    setPresets(readStoredPresets(presetScope));
    setPresetNote("");
  }, [presetScope]);

  const applyBatch = useCallback((next: { index: number; total: number; failed: number } | null) => {
    batchRef.current = next;
    setBatch(next);
  }, []);

  const savePreset = useCallback(() => {
    const decision = presetSaveDecision(presets.length, entitlement);
    if (!decision.allowed) {
      setPresetNote(entitlement.plan === "pro"
        ? `All ${decision.limit} preset slots are saved. Delete one to add another.`
        : `Free keeps ${decision.limit} presets in this browser. Pro keeps 30 on your account.`);
      return;
    }
    const name = (presetNameRef.current?.value ?? "").trim().slice(0, 60) || `Preset ${presets.length + 1}`;
    if (presetNameRef.current) presetNameRef.current.value = "";
    const next = [...presets, { id: presetId(), name, speed, pitch, reverb, format }];
    setPresets(next);
    setPresetNote("");
    writeStoredPresets(presetScopeRef.current || "device", next);
  }, [entitlement, format, pitch, presets, reverb, speed]);

  const loadPreset = useCallback((preset: SavedPreset) => {
    setSpeed(preset.speed);
    setPitch(preset.pitch);
    setReverb(preset.reverb);
    setFormat(preset.format);
    setPresetNote("");
  }, []);

  const deletePreset = useCallback((id: string) => {
    setPresets((current) => {
      const next = current.filter((preset) => preset.id !== id);
      writeStoredPresets(presetScopeRef.current || "device", next);
      return next;
    });
    setPresetNote("");
  }, []);

  // Batch export (Pro buyout): every dropped or selected file renders with
  // the one settings run and is handed to the visitor as it finishes. Free
  // visitors keep the single-song flow — only the first file is ever opened.
  const openFiles = useCallback((files: File[]) => {
    const list = Array.from(files).filter((file) => !!file);
    if (!list.length) return;
    const batchMode = entitlement.batchExport && list.length > 1;
    batchQueueRef.current = batchMode ? list.slice(1) : [];
    batchActiveRef.current = batchMode;
    applyBatch(batchMode ? { index: 1, total: list.length, failed: 0 } : null);
    setBatchNote("");
    void loadFile(list[0]).then(() => {
      if (batchMode && bufferRef.current) apply();
    });
  }, [apply, applyBatch, entitlement.batchExport, loadFile]);

  const advanceBatch = useCallback(() => {
    const next = batchQueueRef.current.shift();
    if (!next) {
      batchActiveRef.current = false;
      const finished = batchRef.current;
      if (finished) {
        setBatchNote(`Batch finished — ${finished.total - finished.failed} of ${finished.total} exported${finished.failed ? `, ${finished.failed} skipped` : ""}.`);
      }
      applyBatch(null);
      return;
    }
    applyBatch(batchRef.current ? { ...batchRef.current, index: batchRef.current.index + 1 } : null);
    void loadFile(next).then(() => {
      if (bufferRef.current) {
        apply();
        return;
      }
      applyBatch(batchRef.current ? { ...batchRef.current, failed: batchRef.current.failed + 1 } : null);
      advanceRef.current();
    });
  }, [apply, applyBatch, loadFile]);
  useEffect(() => { advanceRef.current = advanceBatch; }, [advanceBatch]);

  // A file that fails mid-batch is skipped and honestly counted.
  useEffect(() => {
    if (!batchActiveRef.current || phase !== "error") return;
    const timer = window.setTimeout(() => {
      applyBatch(batchRef.current ? { ...batchRef.current, failed: batchRef.current.failed + 1 } : null);
      advanceRef.current();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [applyBatch, batch, phase]);

  const reset = useCallback(() => {
    stopWorker();
    clearResult();
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    bufferRef.current = null;
    batchQueueRef.current = [];
    batchActiveRef.current = false;
    applyBatch(null);
    setBatchNote("");
    setFileMeta(null);
    setError(null);
    setPlayingOriginal(false);
    if (fileRef.current) fileRef.current.value = "";
    setPhase("idle");
  }, [applyBatch, clearResult, stopWorker]);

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

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const files = event.dataTransfer.files;
      if (files?.length) openFiles(Array.from(files));
    },
    [openFiles],
  );

  const labelValue = (suffix: string, v: number) => `${suffix === "%" ? Math.round(v) : speedText(v)}${suffix}`;

  const deck = (
    <div className={hasFile ? "sr-deck" : "sr-deck sr-no-file"}>
      {confirmation.status === "checking" || confirmation.status === "awaiting" ? (
        <p className="ss-hint" role="status" data-purchase-confirmation="pending">
          Confirming your purchase on the server — Pro stays locked until the server confirms it.
        </p>
      ) : null}
      {confirmation.status === "failed" ? (
        <p className="ss-hint" role="status" data-purchase-confirmation="failed">
          We couldn't confirm your purchase yet.{" "}
          <button type="button" className="sr-quiet-link" onClick={retryConfirmation}>Check again</button>
        </p>
      ) : null}
      {batch ? (
        <p className="ss-hint" role="status" data-batch-progress>
          Rendering file {batch.index} of {batch.total} with the same settings…
        </p>
      ) : null}
      {batchNote ? <p className="ss-hint" role="status">{batchNote}</p> : null}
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
              <input ref={fileRef} type="file" data-tool-input="audio" multiple={entitlement.batchExport} accept=".mp3,.wav,.flac,.ogg,.aac,audio/*" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => { if (e.target.files?.length) openFiles(Array.from(e.target.files)); }} />
            </label>
          </div>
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
            file={<input ref={fileRef} type="file" data-tool-input="audio" multiple={entitlement.batchExport} accept=".mp3,.wav,.flac,.ogg,.aac,audio/*" onClick={(e) => { e.currentTarget.value = ""; }} onChange={(e) => { if (e.target.files?.length) openFiles(Array.from(e.target.files)); }} />}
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
          <input id="sr-speed" type="range" data-tool-input="speed" min={0.5} max={1} step={0.01} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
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
        <div className="sr-preset-box" data-tool-presets="">
          <div className="ss-cluster sr-preset-save">
            <input ref={presetNameRef} type="text" maxLength={60} placeholder="Preset name" aria-label="Preset name" className="sr-preset-name" />
            <button type="button" className="ss-secondary" onClick={savePreset}>Save preset</button>
          </div>
          <p className="ss-small" data-preset-count>
            {presets.length} / {entitlement.savedPresets} presets saved{account.status === "signed-in" ? " on this account" : " in this browser"}
          </p>
          {presetNote ? <p className="ss-hint" role="status">{presetNote}</p> : null}
          {presetNote && entitlement.plan !== "pro" ? (
            <a className="sr-quiet-link" href="/pricing/">Get Pro — 30 presets and batch export for a one-time $4.99</a>
          ) : null}
          {presets.length ? (
            <ul className="sr-preset-list">
              {presets.map((preset) => (
                <li key={preset.id} className="sr-preset-row">
                  <button type="button" className="ss-secondary sr-preset-load" onClick={() => loadPreset(preset)}>{preset.name}</button>
                  <span className="ss-small sr-preset-meta">
                    {speedText(preset.speed)} · {Math.round(preset.reverb)}% · {preset.pitch === "preserved" ? t.pitchPreserved : t.pitchLinked} · {preset.format.toUpperCase()}
                  </span>
                  <button type="button" className="sr-quiet-link" onClick={() => deletePreset(preset.id)} aria-label={`Delete ${preset.name}`}>Delete</button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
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
    <div data-tool="slowed-reverb-maker" data-capability="slowed-reverb-maker" data-operation="tool-spec" data-state={dataState} data-task-reason={phase === "error" ? error : undefined} data-entitlement-plan={entitlement.plan} data-batch-export={entitlement.batchExport ? "true" : "false"} data-preset-limit={entitlement.savedPresets}>
      <ToolFrame id="slowed-reverb" label={t.deckName} state={dataState} error={phase === "error" ? error ?? undefined : undefined} options={<Fields><Field label={t.formatLabel} htmlFor="sr-format"><select id="sr-format" data-tool-input="format" value={format} onChange={(e) => setFormat(e.target.value === "mp3" ? "mp3" : "wav")}><option value="wav">WAV</option><option value="mp3">MP3</option></select></Field><p className="ss-small sr-mp3-note">{t.mp3Note}</p></Fields>} optionsLabel={t.moreOptions}>
        {deck}
      </ToolFrame>
      <audio ref={originalAudioRef} src={originalUrlRef.current ?? undefined} preload="none" onPlay={() => setPlayingOriginal(true)} onPause={() => setPlayingOriginal(false)} onEnded={() => setPlayingOriginal(false)} />
    </div>
  );
}

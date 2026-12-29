// Runs the hand model on a live camera. Loaded only when you ask for the camera.
// The model runs in a web worker where it can. It takes one picture at a time and always the newest, so the hand on
// screen doesn't fall behind. It uses the graphics chip and falls back to the processor.

import { MEDIAPIPE_VERSION } from './frame.js';
import { loadManifest, resolveModel, createDetector } from './model.js';

const CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
const DEFAULT_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

/**
 * @param {object} o
 * @param {number} o.numHands
 * @param {'auto'|'GPU'|'CPU'} o.delegate
 * @param {string} [o.modelBase] base for wasm + vision bundle (default pinned CDN)
 * @param {string} [o.modelUrl] full URL of hand_landmarker.task (default google storage)
 * @param {number} o.fps target fps
 * @param {HTMLVideoElement} [o.video] existing video element to reuse
 * @param {function} [o.getUserMedia] override for navigator.mediaDevices.getUserMedia
 * @param {function} o.onRaw (raw, t, latencyMs)
 * @param {function} o.onResolved (delegate)
 * @param {function} o.onStats (stats)
 * @returns {Promise<{start:function, stop:function}>}
 */
export async function createCameraEngine(o) {
  const modelBase = o.modelBase || CDN;
  // Explicit modelUrl is a self-host override; otherwise the model is chosen from
  // the self-host MANIFEST (modelBase), falling back to the public hand model on
  // the CDN path (no modelBase).
  const modelUrl = o.modelUrl || (o.modelBase ? undefined : DEFAULT_MODEL);
  const targetFps = o.fps || 30;

  // 1) REQUEST THE CAMERA FIRST — before importing the (large) vision bundle, so
  //    the permission prompt and stream warm up in parallel with model load.
  const gum = o.getUserMedia || ((c) => navigator.mediaDevices.getUserMedia(c));
  // `o.videoSize` ({width,height}): a surface that needs speed more than detail asks for a smaller picture.
  const size = o.videoSize || { width: 1280, height: 720 };
  const streamP = gum({ video: { facingMode: 'user', width: { ideal: size.width }, height: { ideal: size.height }, frameRate: { ideal: targetFps } }, audio: false });

  // 2) In parallel, try the Web Worker path (OffscreenCanvas / ImageBitmap).
  let worker = canUseWorker() ? spawnWorker(modelBase, o.modelBase, modelUrl, o.numHands, o.delegate) : null;

  const video = o.video || makeVideo();
  let stream;
  try { stream = await streamP; } catch (e) { if (worker) worker.terminate(); throw e; }
  video.srcObject = stream;
  await video.play().catch(() => {});

  // Main-thread detector is created only if the worker path is unavailable or fails.
  // `detector.detect(input, ts)` returns an already-normalised raw record, so the
  // tick loop never branches on HandLandmarker vs GestureRecognizer.
  let detector = null;
  let delegate = o.delegate;
  let model, sha256, version;
  if (worker) {
    try {
      const info = await worker.ready; // {delegate, model, sha256, version}
      delegate = info.delegate; model = info.model; sha256 = info.sha256; version = info.version;
    } catch (e) {
      // The worker could not load the model: use the main thread instead of waiting for ever.
      worker.terminate();
      worker = null;
    }
  }
  if (!worker) {
    try {
      const made = await makeLandmarker(modelBase, o.modelBase, modelUrl, o.numHands, o.delegate);
      detector = made.detector;
      delegate = made.delegate;
      model = made.model; sha256 = made.sha256; version = made.version;
    } catch (e) {
      stream.getTracks().forEach((tr) => tr.stop()); // no model: don't leave the camera on
      const err = new Error('hand model did not load: ' + ((e && e.message) || e));
      err.name = 'ModelLoadError';
      throw err;
    }
  }
  o.onResolved && o.onResolved({ delegate, model, sha256, version });

  // Adaptive state.
  let scale = 1; // 1 = full res; dropped toward 0.5 under load
  let dropped = 0;
  let last = 0; // last processed time
  let emaLat = 0; // ema latency ms
  let frames = 0;
  let statWindowStart = 0;
  let running = false;
  let busy = false; // a picture is with the model now
  let rafId = 0;

  const minInterval = 1000 / targetFps;

  async function onTick(nowMs, meta) {
    if (!running) return;
    schedule();
    // Frame pacing: hold the target fps; count skipped frames as dropped.
    if (nowMs - last < minInterval * 0.9) return; // 0.9: a 30 fps camera jitters around 33 ms
    // ONE picture at a time. The camera is faster than the model on most phones; without this every picture
    // queued behind the last and the hand fell seconds behind, more the longer it ran (29 Dec 2026). A picture
    // that arrives while the model works is skipped; the next one is newer anyway.
    if (busy) { dropped += 1; return; }
    busy = true;
    const since = nowMs - last;
    if (last && since > minInterval * 1.8) dropped += Math.floor(since / minInterval) - 1;
    last = nowMs;

    const t0 = perfNow();
    let raw = null;
    try {
      if (worker) {
        const bitmap = await createImageBitmap(video, { resizeWidth: Math.round(video.videoWidth * scale) || undefined });
        raw = await worker.detect(bitmap, Math.round(nowMs));
      } else {
        raw = detector.detect(video, Math.round(nowMs));
      }
    } catch (e) {
      dropped += 1;
      return;
    } finally {
      busy = false;
    }
    if (!running) return; // stopped while the model was working
    const lat = perfNow() - t0;
    emaLat = emaLat ? emaLat * 0.8 + lat * 0.2 : lat;

    // 5) Adapt: if inference can't keep the budget, drop resolution; recover when fast.
    if (emaLat > minInterval * 1.1 && scale > 0.5) scale = Math.max(0.5, scale - 0.1);
    else if (emaLat < minInterval * 0.6 && scale < 1) scale = Math.min(1, scale + 0.1);

    frames += 1;
    o.onRaw && o.onRaw(raw, Math.round(nowMs), Math.round(emaLat));

    // Stats roughly once a second.
    if (nowMs - statWindowStart >= 1000) {
      const fps = Math.round((frames * 1000) / (nowMs - statWindowStart));
      o.onStats && o.onStats({ fps, latencyMs: Math.round(emaLat), dropped, scale });
      frames = 0;
      statWindowStart = nowMs;
    }
  }

  // 3) requestVideoFrameCallback when available, else requestAnimationFrame.
  const hasRVFC = typeof video.requestVideoFrameCallback === 'function';
  function schedule() {
    if (!running) return;
    if (hasRVFC) rafId = video.requestVideoFrameCallback((t, meta) => onTick(t, meta));
    else rafId = requestAnimationFrame((t) => onTick(t));
  }

  function start() {
    if (running) return;
    running = true;
    statWindowStart = perfNow();
    schedule();
  }

  function stop() {
    running = false;
    if (hasRVFC && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(rafId);
    else cancelAnimationFrame(rafId);
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    if (worker) worker.terminate();
    if (detector && detector.close) detector.close();
  }

  return { start, stop };
}

// ── helpers ──────────────────────────────────────────────────────────────────

/** How long the worker gets to download (about 17 MB the first time) and set up the model. */
const WORKER_READY_MS = 60000;

function perfNow() {
  return typeof performance !== 'undefined' ? performance.now() : 0;
}

function makeVideo() {
  const v = document.createElement('video');
  v.playsInline = true;
  v.muted = true;
  v.autoplay = true;
  return v;
}

/**
 * Create the detector on the main thread, GPU with automatic CPU fallback. Reads
 * the self-host MANIFEST (`selfHostBase`) to pick the model — prefer
 * hand_landmarker.task, else drive gesture_recognizer.task — and stamps the
 * chosen model + its sha256 + version from the manifest.
 * @returns {Promise<{detector:object, delegate:string, model:string, sha256:(string|null), version:(string|undefined)}>}
 */
export async function makeLandmarker(modelBase, selfHostBase, modelUrl, numHands, want) {
  const vision = await import(/* @vite-ignore */ `${modelBase}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${modelBase}/wasm`);
  const manifest = await loadManifest(selfHostBase);
  const resolved = resolveModel(manifest, { modelBase: selfHostBase || modelBase, modelUrl });
  const detector = await createDetector(vision, fileset, {
    model: resolved.model,
    modelUrl: resolved.modelUrl,
    numHands,
    delegate: want,
  });
  return { detector, delegate: detector.delegate, model: resolved.model, sha256: resolved.sha256, version: resolved.version };
}

function canUseWorker() {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function';
}

/** Spawn the inference worker and wrap it in a small request/response API. */
function spawnWorker(modelBase, selfHostBase, modelUrl, numHands, delegate) {
  const w = new Worker(new URL('./infer-worker.js', import.meta.url)); // classic on purpose, see infer-worker.js
  let seq = 0;
  const pending = new Map();
  let resolveReady, rejectReady;
  const ready = new Promise((r, j) => { resolveReady = r; rejectReady = j; });
  ready.catch(() => {}); // the camera prompt may still be open when the worker fails
  // A phone that accepts the worker but never finishes setting it up must not hang the page.
  const timer = setTimeout(() => rejectReady(new Error('the worker took too long')), WORKER_READY_MS);
  ready.then(() => clearTimeout(timer), () => clearTimeout(timer));
  w.onerror = (ev) => rejectReady(new Error((ev && ev.message) || 'the worker did not start'));
  w.onmessage = (ev) => {
    const m = ev.data;
    // `ready` resolves to {delegate, model, sha256, version} — the manifest-stamped model.
    if (m.type === 'ready') return resolveReady({ delegate: m.delegate, model: m.model, sha256: m.sha256, version: m.version });
    if (m.type === 'error') return rejectReady(new Error(m.error));
    if (m.type === 'result') {
      const p = pending.get(m.id);
      if (p) {
        pending.delete(m.id);
        p(m.raw);
      }
    }
  };
  w.postMessage({ type: 'init', modelBase, selfHostBase, modelUrl, numHands, delegate });
  return {
    ready,
    detect(bitmap, ts) {
      const id = ++seq;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        w.postMessage({ type: 'frame', id, bitmap, ts }, [bitmap]);
      });
    },
    terminate() {
      w.terminate();
    },
  };
}

// Hands from a camera or from a recording. Both give the same frames.
// The picture never leaves this folder: there is no canvas export, no recording and no upload in it, and a test checks
// that. The only downloads are the hand model and its runtime.

import { frameFromRaw, makeStamp, MEDIAPIPE_VERSION, MODEL, LANDMARK_LIB, userFromLabel } from './frame.js';
import { replayFrames, parseNDJSON, recordToLine } from './replay.js';
import { toDisplay } from './display.js';
import {
  createDetector, normalizeResult, resolveModel, loadManifest,
  LANDMARKER_MODEL, RECOGNIZER_MODEL,
} from './model.js';

export { toDisplay, frameFromRaw, makeStamp, userFromLabel };
export { replayFrames, parseNDJSON, recordToLine };
export { MEDIAPIPE_VERSION, MODEL, LANDMARK_LIB };
export { createDetector, normalizeResult, resolveModel, loadManifest };
export { LANDMARKER_MODEL, RECOGNIZER_MODEL };

/**
 * Create a capture pipeline.
 * @param {object} opts
 * @param {'camera'|'replay'} [opts.source='camera']
 * @param {number} [opts.numHands=2]
 * @param {'auto'|'GPU'|'CPU'} [opts.delegate='auto']
 * @param {string} [opts.modelBase] base URL for self-hosted wasm + model (camera)
 * @param {function} [opts.onFrame] called with each emitted Frame
 * @param {function} [opts.onStats] called periodically with stats
 * @param {string|null} [opts.sha256] known model sha256 for the stamp
 * @param {string} [opts.ndjson] replay NDJSON text
 * @param {Array}  [opts.records] replay records (alternative to ndjson)
 * @param {number} [opts.fps=30] target / virtual fps
 * @param {object} [opts.video] camera: a <video> element (browser)
 * @param {function} [opts.getUserMedia] camera: override for navigator.mediaDevices.getUserMedia
 * @returns {{start:function, stop:function, stats:object}}
 */
export function createCapture(opts = {}) {
  const {
    source = 'camera',
    numHands = 2,
    delegate = 'auto',
    modelBase,
    onFrame = () => {},
    onStats = () => {},
    sha256 = undefined,
    ndjson,
    records,
    fps = 30,
  } = opts;

  const stats = {
    source,
    fps: 0,
    latencyMs: 0,
    dropped: 0,
    frames: 0,
    delegate: delegate === 'auto' ? 'pending' : delegate,
    targetFps: fps,
  };

  let running = false;
  let camera = null; // populated for the camera path
  // Resolved model identity for the camera path (null until start): which task
  // bundle (gesture_recognizer | hand_landmarker), its sha256 and version read
  // from the self-host MANIFEST. Non-camera paths keep the module defaults.
  let resolved = null;

  // Stamp delegate for the non-camera paths is the source itself; camera resolves
  // its real GPU/CPU/WASM delegate AND its model (from the manifest) at start,
  // reported back via onResolved and stamped on every frame.
  function stampFor(deleg) {
    if (resolved) {
      return makeStamp({ delegate: deleg, model: resolved.model, sha256: resolved.sha256, version: resolved.version });
    }
    return makeStamp({ delegate: deleg, sha256: sha256 });
  }

  // Emit one Frame built from a {t, raw, source?} record. `virtualDt` keeps the
  // reported fps meaningful on the deterministic (no-wall-clock) paths.
  function emit(rec, stamp, prevT) {
    const s = rec.source || stamp;
    const frame = frameFromRaw(rec.raw, rec.t, s);
    stats.frames += 1;
    if (prevT != null && rec.t > prevT) stats.fps = Math.round(1000 / (rec.t - prevT));
    onFrame(frame);
    return rec.t;
  }

  async function runGenerator(gen, stamp) {
    let prevT = null;
    for (const rec of gen) {
      if (!running) break;
      prevT = emit(rec, stamp, prevT);
      // yield to the event loop so callers can stop() and the UI can paint.
      await Promise.resolve();
    }
    onStats({ ...stats });
  }

  async function start() {
    if (running) return;
    running = true;

    if (source === 'replay') {
      stats.delegate = 'replay';
      const recs = records || parseNDJSON(ndjson || '', { fps });
      // Cap to numHands if a recorded frame carries more hands than requested.
      const capped = recs.map((r) => capHands(r, numHands));
      await runGenerator(replayFrames({ records: capped }), stampFor('replay'));
      running = false;
      return;
    }

    if (source === 'camera') {
      // Browser-only. Dynamically imported so Node (recordings, tests) never
      // pulls in @mediapipe/tasks-vision or DOM globals.
      const { createCameraEngine } = await import('./camera.js');
      camera = await createCameraEngine({
        numHands,
        delegate,
        modelBase,
        fps,
        onResolved: (info) => {
          // Back-compat: a bare delegate string, or {delegate, model, sha256, version}.
          if (typeof info === 'string') { stats.delegate = info; return; }
          stats.delegate = info.delegate;
          resolved = { model: info.model, sha256: info.sha256, version: info.version };
        },
        onRaw: (raw, t, lat) => {
          if (!running) return;
          stats.latencyMs = lat;
          emit({ t, raw }, stampFor(stats.delegate), null);
        },
        onStats: (s) => {
          Object.assign(stats, s);
          onStats({ ...stats });
        },
        ...opts,
      });
      await camera.start();
      return;
    }

    running = false;
    throw new Error('unknown source: ' + source);
  }

  function stop() {
    running = false;
    if (camera) camera.stop();
  }

  return { start, stop, stats };
}

/** Return a copy of a replay record with at most `n` hands. */
function capHands(rec, n) {
  const raw = rec.raw;
  if (!raw || !Array.isArray(raw.landmarks) || raw.landmarks.length <= n) return rec;
  const slice = (a) => (Array.isArray(a) ? a.slice(0, n) : a);
  return {
    ...rec,
    raw: {
      ...raw,
      landmarks: slice(raw.landmarks),
      worldLandmarks: slice(raw.worldLandmarks),
      handedness: slice(raw.handedness),
    },
  };
}

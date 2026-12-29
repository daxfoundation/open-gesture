// Picks the hand model and builds a detector for it. Works with hand_landmarker.task or gesture_recognizer.task;
// both give the same 21 points. Hands only.

export const LANDMARKER_MODEL = 'hand_landmarker';
export const RECOGNIZER_MODEL = 'gesture_recognizer';

export const LANDMARKER_PATH = 'models/hand_landmarker/float16/1/hand_landmarker.task';
export const RECOGNIZER_PATH = 'models/gesture_recognizer/float16/1/gesture_recognizer.task';

// The MediaPipe vision-tasks constructor, per-frame method and result KIND for
// each model this factory knows. The `kind` drives normalizeResult + the task
// option (numHands / numPoses / numFaces) so no caller branches on the model.
function modelSpec(model) {
  if (model === LANDMARKER_MODEL) return { ctor: 'HandLandmarker', method: 'detectForVideo', kind: 'hand' };
  if (model === RECOGNIZER_MODEL) return { ctor: 'GestureRecognizer', method: 'recognizeForVideo', kind: 'hand' };
  return null;
}

/** Join a base URL and a relative path with exactly one slash. */
function joinUrl(base, path) {
  if (!base) return path;
  return String(base).replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
}

/** Does a manifest actually list any files/models (vs. being a bare pointer)? */
function hasFileList(m) {
  return !!(m && ((Array.isArray(m.files) && m.files.length) || (Array.isArray(m.models) && m.models.length)));
}

/** Prefix every file/model path in a manifest with `prefix` (e.g. '0.10.14') so that
 *  `resolveModel(manifest, {modelBase})` joins the ORIGINAL base + prefixed path and still
 *  lands on the served file after following a pointer. Returns a shallow copy. */
function prefixManifest(manifest, prefix) {
  const pre = String(prefix).replace(/^\/+|\/+$/g, '');
  if (!pre) return manifest;
  const out = { ...manifest };
  if (Array.isArray(manifest.files)) out.files = manifest.files.map((f) => ({ ...f, path: joinUrl(pre, f.path) }));
  if (Array.isArray(manifest.models)) out.models = manifest.models.map((p) => joinUrl(pre, p));
  return out;
}

/** Dynamic JSON import of a MANIFEST.json URL; null on any failure. */
async function importManifest(url) {
  try {
    const mod = await import(/* @vite-ignore */ url, { with: { type: 'json' } });
    return (mod && (mod.default || mod)) || null;
  } catch (e) {
    return null;
  }
}

/**
 * Load `{modelBase}/MANIFEST.json` via a dynamic JSON import (the same self-host
 * origin as the vision bundle + wasm — NOT an ad-hoc network call). Returns the
 * parsed manifest, or `null` if there is no base / the import is unsupported /
 * the file is absent, so callers fall back to a default model path.
 *
 * ONE-TRUTH layout: the real, hashed manifest lives INSIDE the version dir
 * (`{modelBase}/0.10.14/MANIFEST.json`) and the unversioned root carries only a
 * tiny pointer `{base:"0.10.14/",version}`. If this base resolves to a pointer
 * (no file list, has `base`), follow it one hop into the version dir and prefix
 * the loaded paths so `resolveModel(manifest, {modelBase})` still lands on the
 * served file. Callers that already pass the versioned base read it directly.
 * @param {string} [modelBase]
 * @returns {Promise<object|null>}
 */
export async function loadManifest(modelBase) {
  if (!modelBase) return null;
  const manifest = await importManifest(joinUrl(modelBase, 'MANIFEST.json'));
  if (!manifest) return null;
  // Follow a pointer: a manifest with a `base` and no file list redirects to the version dir.
  if (manifest.base && !hasFileList(manifest)) {
    const inner = await importManifest(joinUrl(joinUrl(modelBase, manifest.base), 'MANIFEST.json'));
    if (!inner) return null;
    return prefixManifest(inner, manifest.base);
  }
  return manifest;
}

/** Find the manifest file entry whose served path ends with `name`. */
function fileEndingWith(manifest, name) {
  const files = (manifest && Array.isArray(manifest.files) && manifest.files) || [];
  const hit = files.find((f) => f && typeof f.path === 'string' && f.path.endsWith(name));
  if (hit) return { path: hit.path, sha256: hit.sha256 || null };
  // Older/leaner manifests may list only `models: string[]` (paths, no sha).
  const models = (manifest && Array.isArray(manifest.models) && manifest.models) || [];
  const p = models.find((m) => typeof m === 'string' && m.endsWith(name));
  return p ? { path: p, sha256: null } : null;
}

/**
 * Choose the model from a manifest: prefer `hand_landmarker.task` when listed,
 * else `gesture_recognizer.task`. Returns `{model, path, sha256}` or `null`.
 * @param {object|null} manifest
 */
export function pickModel(manifest) {
  const hand = fileEndingWith(manifest, 'hand_landmarker.task');
  if (hand) return { model: LANDMARKER_MODEL, path: hand.path, sha256: hand.sha256 };
  const rec = fileEndingWith(manifest, 'gesture_recognizer.task');
  if (rec) return { model: RECOGNIZER_MODEL, path: rec.path, sha256: rec.sha256 };
  return null;
}

export function resolveModel(manifest, { modelBase, modelUrl } = {}) {
  const version = manifest && manifest.version;
  if (modelUrl) {
    const files = (manifest && Array.isArray(manifest.files) && manifest.files) || [];
    const match = files.find((f) => f && typeof f.path === 'string' && modelUrl.endsWith(f.path));
    const model = /gesture_recognizer/.test(modelUrl) ? RECOGNIZER_MODEL : LANDMARKER_MODEL;
    return { model, modelUrl, sha256: (match && match.sha256) || null, version };
  }
  const picked = pickModel(manifest);
  if (picked) return { model: picked.model, modelUrl: joinUrl(modelBase, picked.path), sha256: picked.sha256, version };
  if (modelBase) return { model: RECOGNIZER_MODEL, modelUrl: joinUrl(modelBase, RECOGNIZER_PATH), sha256: null, version };
  return { model: LANDMARKER_MODEL, modelUrl: null, sha256: null, version };
}

export function normalizeResult(res, model) {
  const raw = {
    landmarks: (res && res.landmarks) || [],
    worldLandmarks: (res && res.worldLandmarks) || [],
    handedness: (res && (res.handedness || res.handednesses)) || [],
  };
  if (model === RECOGNIZER_MODEL) {
    const gestures = (res && res.gestures) || [];
    raw.recognizer = raw.landmarks.map((_, i) => {
      const top = gestures[i] && gestures[i][0];
      return top ? { categoryName: top.categoryName, score: top.score } : { categoryName: 'None', score: 0 };
    });
  }
  return raw;
}

/**
 * Build a detector: the graphics chip first, the processor if that fails.
 * detect(input, ts) returns {landmarks, worldLandmarks, handedness}.
 * @param {object} vision the tasks-vision module (real or mocked in tests)
 * @param {object} fileset FilesetResolver result
 * @param {{model:string, modelUrl:string, delegate:string, numHands?:number}} o
 * @returns {Promise<{detect:function, delegate:string, close:function}>}
 */
export async function createDetector(vision, fileset, o) {
  const spec = modelSpec(o.model);
  if (!spec) throw new Error('unknown model: ' + o.model);
  const Ctor = vision[spec.ctor];
  if (!Ctor) throw new Error('tasks-vision has no ' + spec.ctor);
  // Per-kind task option (MediaPipe ignores the others; we only pass the relevant one).
  const taskOpts = { runningMode: 'VIDEO' };
  taskOpts.numHands = o.numHands ?? 2;
  const order = o.delegate === 'CPU' ? ['CPU'] : o.delegate === 'GPU' ? ['GPU'] : ['GPU', 'CPU'];
  let lastErr = null;
  for (const deleg of order) {
    try {
      const engine = await Ctor.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: o.modelUrl, delegate: deleg },
        ...taskOpts,
      });
      return {
        delegate: deleg,
        detect: (input, ts) => normalizeResult(engine[spec.method](input, ts), o.model),
        close: () => engine.close && engine.close(),
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('could not create detector for ' + o.model);
}

// The hand model, off the main thread. This must stay a classic worker: MediaPipe loads its runtime with
// importScripts(), which fails in a module worker. So there is no static import here.

let detector = null;
let canvas = null;
let ctx = null;

async function init({ modelBase, selfHostBase, modelUrl, numHands, delegate }) {
  const { loadManifest, resolveModel, createDetector } = await import('./model.js');
  const vision = await import(/* @vite-ignore */ `${modelBase}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${modelBase}/wasm`);
  // Pick the model from the self-host MANIFEST: prefer hand_landmarker.task, else
  // drive gesture_recognizer.task (identical 21-point landmarks + a gesture head).
  const manifest = await loadManifest(selfHostBase);
  const resolved = resolveModel(manifest, { modelBase: selfHostBase || modelBase, modelUrl });
  detector = await createDetector(vision, fileset, {
    model: resolved.model,
    modelUrl: resolved.modelUrl,
    numHands,
    delegate,
  });
  postMessage({ type: 'ready', delegate: detector.delegate, model: resolved.model, sha256: resolved.sha256, version: resolved.version });
}

function detect({ id, bitmap, ts }) {
  if (!detector) {
    postMessage({ type: 'result', id, raw: { landmarks: [], worldLandmarks: [], handedness: [] } });
    bitmap.close && bitmap.close();
    return;
  }
  if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    ctx = canvas.getContext('2d');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close && bitmap.close();
  // Already normalised (landmarks + worldLandmarks + handedness [+ recognizer]),
  // UNMIRRORED, z kept, plain data (structured-cloneable).
  let raw = null;
  try { raw = detector.detect(canvas, ts); } catch (e) { /* a frame without a result, never a frozen loop */ }
  postMessage({ type: 'result', id, raw: raw || { landmarks: [], worldLandmarks: [], handedness: [] } });
}

onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'init') init(m).catch((e) => postMessage({ type: 'error', error: String((e && e.message) || e) }));
  else if (m.type === 'frame') detect(m);
};

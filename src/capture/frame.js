// Turns a MediaPipe result into a frame. The points stay exactly as the model gave them: not mirrored, not rounded.
// MediaPipe is pinned to 0.10.14 on purpose. From version 1.0.0 it sends usage numbers to Google; see README.md.

export const MEDIAPIPE_VERSION = '0.10.14';
export const MODEL = 'hand_landmarker';

export const LANDMARK_LIB = 'mediapipe-tasks-vision';

export const KNOWN_SHA256 = null;

export function userFromLabel(label) {
  return label === 'Right' ? 'L' : 'R';
}

export function makeStamp({ delegate = 'unknown', version = MEDIAPIPE_VERSION, ver, lib = LANDMARK_LIB, sha256 = KNOWN_SHA256, model = MODEL } = {}) {
  return { lib, ver: ver || version, model, sha256, version, delegate };
}

export function frameFromRaw(raw, t, stamp) {
  const landmarks = raw.landmarks || [];
  const worlds = raw.worldLandmarks || [];
  const handed = raw.handedness || [];
  const hands = [];
  for (let i = 0; i < landmarks.length; i++) {
    const cat = handed[i] && handed[i][0];
    const label = (cat && cat.categoryName) || 'Right';
    hands.push({
      user: userFromLabel(label),
      side: label, // raw MediaPipe label, NOT swapped
      lm: landmarks[i], // unmirrored, z kept — same objects as raw
      world: worlds[i],
      score: cat ? cat.score : 1,
    });
  }
  const frame = { t, hands, pose: null, face: null, sw: null, raw, source: stamp };
  if (raw.recognizer) frame.recognizer = raw.recognizer; // optional: GestureRecognizer head
  return frame;
}

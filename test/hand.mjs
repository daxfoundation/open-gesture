// A made-up hand for the tests, in MediaPipe's order of 21 points.
// Local hand geometry: u to the person's right, v up, unit = palm length. Index -> [extended, curled].
const OPEN = {
  0: [0, 0], 1: [-0.25, 0.25], 2: [-0.45, 0.45], 3: [-0.55, 0.6], 4: [-0.85, 0.95],
  5: [-0.2, 0.95], 6: [-0.22, 1.35], 7: [-0.23, 1.6], 8: [-0.24, 1.8],
  9: [0, 1.0], 10: [0, 1.42], 11: [0, 1.68], 12: [0, 1.9],
  13: [0.18, 0.95], 14: [0.2, 1.33], 15: [0.21, 1.57], 16: [0.22, 1.75],
  17: [0.35, 0.88], 18: [0.4, 1.15], 19: [0.43, 1.33], 20: [0.47, 1.55]
};
const CURL = { 7: [-0.2, 1.05], 8: [-0.2, 0.8], 11: [0, 1.08], 12: [0, 0.82], 15: [0.19, 1.03], 16: [0.19, 0.8], 19: [0.37, 0.95], 20: [0.36, 0.75],
  3: [-0.35, 0.55], 4: [-0.05, 0.6] };
const THUMB_UP = { 3: [-0.3, 1.1], 4: [-0.2, 1.5] };
const FINGER_PTS = [[3, 4], [7, 8], [11, 12], [15, 16], [19, 20]];

// hand({roll: degrees (person's right +), P: palm length, cx, cy, fingers:[thumb,index,middle,ring,pinky] 1/0, thumbUp})
// -> 21 {x,y} in RAW front-camera coordinates (mirrored, like MediaPipe on a selfie camera).
export function hand(o = {}) {
  const roll = (o.roll || 0) * Math.PI / 180, P = o.P || 0.2, cx = o.cx == null ? 0.5 : o.cx, cy = o.cy == null ? 0.75 : o.cy;
  const fingers = o.fingers || [1, 1, 1, 1, 1];
  const pts = {};
  for (let i = 0; i <= 20; i++) pts[i] = OPEN[i].slice();
  fingers.forEach((on, k) => { if (!on) FINGER_PTS[k].forEach((i) => { pts[i] = CURL[i].slice(); }); });
  if (o.thumbUp) { pts[3] = THUMB_UP[3].slice(); pts[4] = THUMB_UP[4].slice(); }
  const out = [];
  for (let i = 0; i <= 20; i++) {
    const [u, v] = pts[i];
    const x = cx + (u * Math.cos(roll) + v * Math.sin(roll)) * P;
    const y = cy - (-u * Math.sin(roll) + v * Math.cos(roll)) * P;
    out.push({ x: 1 - x, y });
  }
  return out;
}

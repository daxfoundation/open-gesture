// Measures teach.js on real recorded hands: node bench/real-hands.mjs
// The data is downloaded, not shipped: 4,787 hands (open, closed, pointing, OK) and 5,296 fingertip paths from
// https://github.com/kinivi/hand-gesture-recognition-mediapipe (Apache 2.0), itself based on work by Kazuhito Takahashi.
// The limits in teach.js were set while looking at these numbers, the recordings are of few people, and neighbours in
// the list are near copies. So this is a check that a change didn't make things worse, not a promise for your hands.
import { createTeacher, shapeOf, pathOf } from '../src/teach.js';

const FROM = 'https://raw.githubusercontent.com/kinivi/hand-gesture-recognition-mediapipe/0e737bb8c45ea03f6fafb1f5dbfe9246c34a8003/model/';
const get = async (p) => {
  const r = await fetch(FROM + p);
  if (!r.ok) throw new Error(`${p}: ${r.status}`);
  return (await r.text()).trim().split('\n').map((l) => l.split(',').map(Number));
};
const points = (row, sx = 1, sy = 1) => { const o = []; for (let i = 1; i + 1 < row.length; i += 2) o.push({ x: row[i] * sx, y: row[i + 1] * sy }); return o; };
let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pct = (a, b) => ((100 * a) / b).toFixed(0).padStart(4) + ' %';

function run(kind, sets, k, opts, strangers) {
  let right = 0, wrong = 0, n = 0, fired = 0, m = 0;
  const teach = (skip) => {
    const t = createTeacher(opts);
    for (const c in sets) if (c !== skip) for (let i = 0; i < k; i++) t.add(c, kind, pick(sets[c]));
    return t;
  };
  for (let rep = 0; rep < 20; rep++) {
    const t = teach();
    for (const c in sets) {
      for (let i = 0; i < 40; i++) { const j = t.judge(kind, pick(sets[c])).name; n++; if (j === c) right++; else if (j) wrong++; }
      const u = strangers ? t : teach(c);
      for (let i = 0; i < 30; i++) { m++; if (u.judge(kind, pick(strangers || sets[c])).name) fired++; }
    }
  }
  return `${String(k).padStart(3)} examples: right${pct(right, n)}, wrong gesture${pct(wrong, n)}, something you never taught fires${pct(fired, m)}`;
}

const names = ['open', 'closed', 'pointing', 'OK'], hands = {};
for (const r of await get('keypoint_classifier/keypoint.csv')) (hands[names[r[0]]] ??= []).push(shapeOf(points(r)));
for (const [title, opts] of [['where the fingers point counts (the default)', {}], ['pointing any way', { pointsWithin: 180 }]]) {
  console.log(`\nHand shapes, ${title}`);
  for (const k of [1, 3, 5, 10]) console.log(run('still', hands, k, opts));
}

const paths = { clockwise: [], counterclockwise: [] }, other = [];
for (const r of await get('point_history_classifier/point_history.csv')) {
  const p = points(r, 960, 540);
  let len = 0; for (let i = 1; i < p.length; i++) len += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  if (len < 150) continue;
  (r[0] === 1 ? paths.clockwise : r[0] === 2 ? paths.counterclockwise : other).push(pathOf(p));
}
console.log(`\nCircles drawn both ways, cut at any point of the circle; "never taught" is ${other.length} other movements`);
for (const k of [3, 5, 10, 30]) console.log(run('moving', paths, k, {}, other));

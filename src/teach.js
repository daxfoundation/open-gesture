// Teach it your own gestures, by showing them a few times. No training run, no server, no dependency.
//
//   const t = createTeacher({ storage: localStorage });
//   t.record('lamp on', 'still');      // then hold the shape; push() returns { type: 'taught' }
//   t.record('next song', 'moving');   // then make the movement once
//   t.push(frame);                     // every camera frame -> { type: 'gesture', name, ... } or null
//
// A still gesture is a hand shape you hold. It is compared with your own examples (nearest neighbour), by how far each
// fingertip is from the wrist, the knuckles and the other fingertips. That works with either hand and at any tilt.
// Where the fingers point counts too (thumb up is not thumb down), unless you teach it pointing several ways.
// A moving gesture is the path your palm draws. It is compared with dynamic time warping, so your speed and the size
// of the movement don't matter, but its direction does: left is never right.
// Anything too far from every example is no gesture. That matters more than guessing well.
//
// The examples are points from one person's hand. They stay in the storage you pass in. This file sends nothing.

export const TEACH_DEFAULTS = {
  holdMs: 300,        // how long a shape must be held
  rearmMs: 400,       // how long it must be gone before it can fire again
  moveSpeed: 2.5,     // hand sizes per second: faster than this starts a movement
  stillSpeed: 1.2,    // slower than this, for stillMs, ends it
  stillMs: 160,
  maxMoveMs: 3000,    // a longer movement is thrown away
  minPath: 0.8,       // hand sizes: a smaller movement is ignored
  returnMs: 900,      // right after a movement, the hand coming back does not count
  stillReach: 0.24,    // how far from your nearest example still counts (0 = identical)
  moveReach: 0.24,
  margin: 0.9,        // the best match must be clearly nearer than the next gesture
  pointsWithin: 60,   // degrees: fingers must point this close to where an example pointed
  maxExamples: 40,    // per gesture; the oldest go first
};

const PATH_POINTS = 24;
const KEY = 'open-gesture:taught:v1';
const PALM = [0, 5, 9, 13, 17];
const r4 = (v) => Math.round(v * 1e4) / 1e4;

const FINGERS = [[2, 4], [5, 8], [9, 12], [13, 16], [17, 20]];   // [base, tip]
const TIP_PAIRS = [[4, 8], [4, 12], [4, 16], [4, 20], [8, 12], [12, 16], [16, 20], [4, 5], [4, 17]];
const DISTANCES = FINGERS.length * 2 + TIP_PAIRS.length;   // 19
const SHAPE_LENGTH = DISTANCES + 2;                        // and where the fingers point: x, y

/** 21 points -> 21 numbers: 19 distances in hand sizes, then where the stretched fingers point (0,0 for a fist). */
export function shapeOf(lm) {
  const d = (i, j) => Math.hypot(lm[i].x - lm[j].x, lm[i].y - lm[j].y);
  const size = Math.max(d(0, 5), d(0, 9), d(0, 13), d(0, 17), d(5, 17)) || 1e-6;
  const out = [];
  let px = 0, py = 0;
  for (const [base, tip] of FINGERS) {
    out.push(d(tip, 0) / size, d(tip, base) / size);
    const stretch = Math.max(0, d(tip, 0) / (d(base, 0) || 1e-6) - 1.15);
    px += stretch * (lm[tip].x - lm[base].x) / size; py += stretch * (lm[tip].y - lm[base].y) / size;
  }
  for (const [a, b] of TIP_PAIRS) out.push(d(a, b) / size);
  const m = Math.hypot(px, py);
  out.push(m > 0.05 ? px / m : 0, m > 0.05 ? py / m : 0);
  return out.map(r4);
}

/** How different two shapes are, in hand sizes. Where the fingers point is left out; see pointsApart. */
export function shapeDistance(a, b) {
  let s = 0;
  for (let i = 0; i < DISTANCES; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / DISTANCES);
}

/** Degrees between where two shapes point. 0 when one of them points nowhere. */
export function pointsApart(a, b) {
  const [ax, ay, bx, by] = [a[DISTANCES], a[DISTANCES + 1], b[DISTANCES], b[DISTANCES + 1]];
  if ((!ax && !ay) || (!bx && !by)) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))) * 180) / Math.PI;
}

function handSize(lm) {
  return Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y) + Math.hypot(lm[5].x - lm[17].x, lm[5].y - lm[17].y) || 1e-6;
}
function palm(lm) {
  let x = 0, y = 0;
  for (const i of PALM) { x += lm[i].x; y += lm[i].y; }
  return { x: x / PALM.length, y: y / PALM.length };
}

/** A list of {x, y} -> evenly spaced points that start at 0,0 and span 1. Null if nothing moved. */
export function pathOf(points, n = PATH_POINTS) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = at[at.length - 1];
  if (!(total > 0)) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const out = [];
  for (let k = 0, i = 1; k < n; k++) {
    const d = (total * k) / (n - 1);
    while (i < points.length - 1 && at[i] < d) i++;
    const f = at[i] > at[i - 1] ? Math.min(1, (d - at[i - 1]) / (at[i] - at[i - 1])) : 0;
    out.push(r4((points[i - 1].x + (points[i].x - points[i - 1].x) * f - points[0].x) / span),
      r4((points[i - 1].y + (points[i].y - points[i - 1].y) * f - points[0].y) / span));
  }
  return out;
}

/** Dynamic time warping between two paths: the mean gap once one is stretched to fit the other. */
export function pathDistance(a, b, band = 5) {
  const n = a.length / 2, m = b.length / 2;
  let prev = new Array(m + 1).fill(Infinity); prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1).fill(Infinity);
    for (let j = Math.max(1, i - band); j <= Math.min(m, i + band); j++) {
      const d = Math.hypot(a[2 * i - 2] - b[2 * j - 2], a[2 * i - 1] - b[2 * j - 1]);
      cur[j] = d + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    prev = cur;
  }
  return prev[m] / Math.max(n, m);
}

const bare = () => Object.create(null);   // so a gesture can be called "constructor"

export function createTeacher(opts = {}) {
  const o = { ...TEACH_DEFAULTS, ...opts };
  const store = opts.storage || null;
  let taught = bare();        // name -> { kind, examples }
  let rec = null;             // { name, kind, got }
  let trail = [], move = null, slowSince = null;
  let held = null, heldAt = 0, fired = null, goneAt = null, lastMove = null, lastT = -Infinity;

  try { const raw = store && store.getItem(KEY); if (raw) load(JSON.parse(raw)); } catch { taught = bare(); }

  function save() { try { if (store) store.setItem(KEY, JSON.stringify(toJSON())); } catch { /* full or blocked: keep going in memory */ } }
  function toJSON() { return { v: 1, taught }; }
  function load(data) {
    const next = bare();
    if (!data || data.v !== 1 || typeof data.taught !== 'object' || !data.taught) throw new Error('not a saved set of taught gestures');
    for (const [name, g] of Object.entries(data.taught)) {
      const len = g && g.kind === 'still' ? SHAPE_LENGTH : g && g.kind === 'moving' ? PATH_POINTS * 2 : 0;
      if (!len || !Array.isArray(g.examples)) throw new Error('bad gesture: ' + name);
      const ok = g.examples.filter((e) => Array.isArray(e) && e.length === len && e.every(Number.isFinite));
      if (ok.length) next[name] = { kind: g.kind, examples: ok.slice(-o.maxExamples) };
    }
    taught = next;
  }

  /** Shown pointing more than a quarter turn apart? Then where it points doesn't matter for this gesture. */
  const anyWay = (g) => g.examples.some((e) => pointsApart(e, g.examples[0]) > 90);

  /** Nearest gesture of one kind: { name, d, next } or null when nothing of that kind is taught. */
  function nearest(kind, vec, skip) {
    const all = [];
    for (const [name, g] of Object.entries(taught)) {
      if (g.kind !== kind || name === skip) continue;
      const free = kind === 'moving' || anyWay(g);
      let d = Infinity;
      for (const e of g.examples) {
        if (free || pointsApart(vec, e) <= o.pointsWithin) d = Math.min(d, kind === 'still' ? shapeDistance(vec, e) : pathDistance(vec, e));
      }
      all.push({ name, d });
    }
    all.sort((a, b) => a.d - b.d);
    return all.length ? { ...all[0], next: all[1] || null } : null;
  }
  function judge(kind, vec) {
    const m = nearest(kind, vec), reach = kind === 'still' ? o.stillReach : o.moveReach;
    if (!m) return { name: null, why: 'nothing taught yet' };
    if (m.d > reach) return { name: null, why: `nearest is ${m.name}, but too far (${m.d.toFixed(2)} > ${reach.toFixed(2)})` };
    if (m.next && m.d >= o.margin * m.next.d) return { name: null, why: `can't tell ${m.name} from ${m.next.name}` };
    return { name: m.name, confidence: r4(Math.max(0, 1 - m.d / (2 * reach))), why: `${m.d.toFixed(2)} from your ${m.name} (limit ${reach.toFixed(2)})` };
  }

  /** Add one example yourself: a shape from shapeOf() or a path from pathOf(). */
  function add(name, kind, vec) {
    name = String(name).trim();
    if (!name) throw new Error('a gesture needs a name');
    if (kind !== 'still' && kind !== 'moving') throw new Error("kind is 'still' or 'moving'");
    if (taught[name] && taught[name].kind !== kind) throw new Error(`"${name}" is already a ${taught[name].kind} gesture`);
    const near = nearest(kind, vec, name);
    if (!Object.hasOwn(taught, name)) taught[name] = { kind, examples: [] };
    const g = taught[name];
    g.examples.push(vec);
    if (g.examples.length > o.maxExamples) g.examples.shift();
    save();
    return { type: 'taught', name, kind, examples: g.examples.length, looksLike: near && near.d <= (kind === 'still' ? o.stillReach : o.moveReach) ? near.name : null };
  }

  function endMove(t) {
    const pts = move.pts, ms = t - move.t0;
    move = null; slowSince = null;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (len < o.minPath || ms > o.maxMoveMs) return null;
    const path = pathOf(pts);
    if (!path) return null;
    if (rec && rec.kind === 'moving') { const name = rec.name; rec = null; lastMove = null; return { ...add(name, 'moving', path), t }; }
    const dir = { x: pts[pts.length - 1].x - pts[0].x, y: pts[pts.length - 1].y - pts[0].y };
    if (lastMove && t - ms - lastMove.t < o.returnMs && dir.x * lastMove.dir.x + dir.y * lastMove.dir.y < 0) {
      lastMove = null; return null;   // the hand coming back
    }
    const j = judge('moving', path);
    if (!j.name) return null;
    lastMove = { t, dir };
    return { type: 'gesture', name: j.name, kind: 'moving', confidence: j.confidence, why: j.why, t };
  }

  function lost() { trail = []; move = null; slowSince = null; held = null; }

  /** Give it every frame: { t, hands: [{ lm: [21 {x, y}] }] }. The first hand counts. Returns an event or null. */
  function push(frame) {
    const t = frame.t, lm = frame.hands && frame.hands[0] && frame.hands[0].lm;
    if (t - lastT > 500 || t < lastT) lost();
    lastT = t;
    if (!lm || lm.length < 21) {
      const e = move && trail.length ? endMove(t) : null;   // it left the picture: that ends the movement
      lost();
      if (fired && goneAt == null) goneAt = t;
      if (fired && t - goneAt >= o.rearmMs) fired = null;
      return e;
    }
    const size = handSize(lm), c = palm(lm);
    trail.push({ t, x: c.x, y: c.y, size });
    while (trail.length > 1 && t - trail[0].t > 120) trail.shift();
    const a = trail[0], dt = (t - a.t) / 1000;
    const speed = dt > 0 ? Math.hypot(c.x - a.x, c.y - a.y) / size / dt : 0;

    if (!move && speed > o.moveSpeed) {
      const s0 = size;
      move = { t0: a.t, size: s0, pts: trail.map((p) => ({ x: p.x / s0, y: p.y / s0 })) };
      slowSince = null; held = null;
      return null;
    }
    if (move) {
      move.pts.push({ x: c.x / move.size, y: c.y / move.size });
      if (speed < o.stillSpeed) { if (slowSince == null) slowSince = t; } else slowSince = null;
      return slowSince != null && t - slowSince >= o.stillMs ? endMove(t) : null;
    }
    if (speed > o.stillSpeed) { held = null; return null; }

    const shape = shapeOf(lm);
    if (rec && rec.kind === 'still') {
      if (!rec.first || shapeDistance(rec.first, shape) > 0.12) { rec.first = shape; rec.t = t; }
      if (t - rec.t < o.holdMs) return null;
      const name = rec.name; rec = null; fired = name; goneAt = null; held = null;   // don't fire on the shape just taught
      return { ...add(name, 'still', shape), t };
    }
    const j = judge('still', shape);
    if (fired) {
      if (j.name === fired) goneAt = null;
      else if (goneAt == null) goneAt = t;
      if (goneAt != null && t - goneAt >= o.rearmMs) { fired = null; goneAt = null; }
    }
    if (!j.name || j.name === fired) { held = null; return null; }
    if (held !== j.name) { held = j.name; heldAt = t; return null; }
    if (t - heldAt < o.holdMs) return null;
    fired = j.name; goneAt = null; held = null;
    return { type: 'gesture', name: j.name, kind: 'still', confidence: j.confidence, why: j.why, t };
  }

  return {
    push, add, judge,
    /** The next hold (still) or movement (moving) becomes an example of `name`. */
    record(name, kind = 'still') {
      name = String(name).trim();
      if (!name) throw new Error('a gesture needs a name');
      if (kind !== 'still' && kind !== 'moving') throw new Error("kind is 'still' or 'moving'");
      if (Object.hasOwn(taught, name) && taught[name].kind !== kind) throw new Error(`"${name}" is already a ${taught[name].kind} gesture`);
      rec = { name, kind }; held = null;
    },
    cancel() { rec = null; },
    list: () => Object.entries(taught).map(([name, g]) => ({ name, kind: g.kind, examples: g.examples.length })),
    forget(name) { const had = Object.hasOwn(taught, name); delete taught[name]; if (fired === name) fired = null; save(); return had; },
    forgetAll() { taught = bare(); fired = null; try { if (store) store.removeItem(KEY); } catch { /* nothing to remove */ } },
    toJSON, load(data) { load(data); save(); },
  };
}

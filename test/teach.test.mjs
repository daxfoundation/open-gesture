import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher, shapeOf, shapeDistance, pathOf, pathDistance } from '../src/teach.js';
import { hand } from './hand.mjs';

const POSES = { open_palm: {}, fist: { fingers: [0, 0, 0, 0, 0] }, v: { fingers: [0, 1, 1, 0, 0] }, thumbs_up: { fingers: [1, 0, 0, 0, 0], thumbUp: true } };
const makeHand = (pose, { cx = 0.5, cy = 0.5, scale = 0.12 } = {}) => hand({ ...POSES[pose], cx, cy, P: scale });

// A little stage: moves a made-up hand and feeds every frame to the teacher.
function stage(t, start = 0) {
  let now = start, x = 0.5, y = 0.5; const events = [];
  const frame = (pose, extra = {}) => {
    now += 33;
    const hands = pose ? [{ lm: makeHand(pose, { cx: x, cy: y, ...extra }) }] : [];
    const e = t.push({ t: now, hands }); if (e) events.push(e);
  };
  return {
    events,
    hold(pose, ms, extra) { for (let i = 0; i < ms / 33; i++) frame(pose, extra); return this; },
    move(dx, dy, ms, pose = 'open_palm') { const n = Math.round(ms / 33); for (let i = 0; i < n; i++) { x += dx / n; y += dy / n; frame(pose); } return this; },
    names: () => events.filter((e) => e.type === 'gesture').map((e) => e.name),
  };
}

test('a shape shown once is known again, bigger, smaller and elsewhere', () => {
  const t = createTeacher();
  const s = stage(t);
  t.record('peace'); s.hold('v', 500).hold(null, 600);
  t.record('stop'); s.hold('fist', 500).hold(null, 600);
  s.hold('v', 600, { scale: 0.25, cx: 0.3 }).hold(null, 600).hold('fist', 600, { scale: 0.06 });
  assert.deepEqual(s.names(), ['peace', 'stop']);
});

test('a held shape fires once, and again only after it was gone', () => {
  const t = createTeacher(); const s = stage(t);
  t.record('peace'); s.hold('v', 500).hold(null, 600);
  s.hold('v', 3000); assert.deepEqual(s.names(), ['peace']);
  s.hold(null, 100).hold('v', 1000); assert.deepEqual(s.names(), ['peace'], 'a blink of the camera is not a new gesture');
  s.hold(null, 600).hold('v', 600); assert.deepEqual(s.names(), ['peace', 'peace']);
});

test('a shape nobody taught is no gesture', () => {
  const t = createTeacher(); const s = stage(t);
  t.record('peace'); s.hold('v', 500).hold(null, 600);
  s.hold('open_palm', 1000).hold(null, 600).hold('fist', 1000);
  assert.deepEqual(s.names(), []);
});

test('thumb up is not thumb down, until it is shown both ways', () => {
  const up = makeHand('thumbs_up'), down = up.map((p) => ({ x: p.x, y: 1 - p.y }));
  const t = createTeacher();
  t.add('good', 'still', shapeOf(up));
  assert.equal(t.judge('still', shapeOf(up)).name, 'good');
  assert.equal(t.judge('still', shapeOf(down)).name, null);
  t.add('good', 'still', shapeOf(down));
  assert.equal(t.judge('still', shapeOf(down)).name, 'good');
});

test('the other hand works too', () => {
  const lm = makeHand('v'), other = lm.map((p) => ({ x: 1 - p.x, y: p.y }));
  assert.ok(shapeDistance(shapeOf(lm), shapeOf(other)) < 1e-3);
});

test('a movement is known at another speed and size, and left is never right', () => {
  const t = createTeacher(); const s = stage(t);
  s.hold('open_palm', 300); t.record('next', 'moving'); s.move(0.35, 0, 300).hold('open_palm', 1500);
  assert.equal(s.events[0].type, 'taught');
  s.move(-0.35, 0, 300).hold('open_palm', 1500);
  assert.deepEqual(s.names(), []);
  s.move(0.25, 0, 260).hold('open_palm', 1500);
  assert.deepEqual(s.names(), ['next']);
});

test('the hand coming back does not count as the opposite movement', () => {
  const t = createTeacher(); const s = stage(t);
  s.hold('open_palm', 300); t.record('next', 'moving'); s.move(0.3, 0, 300).hold('open_palm', 1500);
  t.record('previous', 'moving'); s.move(-0.3, 0, 300).hold('open_palm', 1500);
  s.move(0.3, 0, 300).hold('open_palm', 300).move(-0.3, 0, 300).hold('open_palm', 1500);
  assert.deepEqual(s.names(), ['next']);
  s.move(-0.3, 0, 300).hold('open_palm', 400);
  assert.deepEqual(s.names(), ['next', 'previous'], 'on its own it does count');
});

test('two gestures that look the same: it says so, and does not guess', () => {
  const t = createTeacher(), v = shapeOf(makeHand('v'));
  t.add('a', 'still', v);
  assert.equal(t.add('b', 'still', v).looksLike, 'a');
  const j = t.judge('still', v);
  assert.equal(j.name, null); assert.match(j.why, /can't tell/);
});

test('gestures are kept, removed, and refused when the saved copy is broken', () => {
  const m = new Map(), storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  createTeacher({ storage }).add('peace', 'still', shapeOf(makeHand('v')));
  const again = createTeacher({ storage });
  assert.deepEqual(again.list(), [{ name: 'peace', kind: 'still', examples: 1 }]);
  assert.throws(() => again.load({ v: 1, taught: { x: { kind: 'other', examples: [] } } }));
  assert.throws(() => again.record('peace', 'moving'), /already a still/);
  assert.equal(again.forget('peace'), true);
  assert.deepEqual(createTeacher({ storage }).list(), []);
  m.set([...m.keys()][0], '{broken'); assert.deepEqual(createTeacher({ storage }).list(), []);
});

test('a name like "constructor" is only a name', () => {
  const t = createTeacher(); t.add('constructor', 'still', shapeOf(makeHand('v')));
  assert.deepEqual(t.list().map((g) => g.name), ['constructor']);
  t.record('toString'); assert.equal(t.forget('valueOf'), false);
});

test('time warping forgives timing, not shape', () => {
  const line = pathOf([{ x: 0, y: 0 }, { x: 1, y: 0 }]), late = pathOf([{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 5, y: 0 }]), up = pathOf([{ x: 0, y: 0 }, { x: 0, y: -1 }]);
  assert.ok(pathDistance(line, late) < 0.01); assert.ok(pathDistance(line, up) > 0.4);
  assert.equal(pathOf([{ x: 1, y: 1 }, { x: 1, y: 1 }]), null);
});

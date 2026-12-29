import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as all from '../index.js';
import { hand } from './hand.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
const code = (f) => readFileSync(SRC + f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"])\/\/[^\n]*/g, '$1 ');

test('no file can send anything, and no picture can be saved', () => {
  assert.ok(files.length > 10);
  for (const f of files) {
    for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'toDataURL', 'toBlob', 'convertToBlob', 'MediaRecorder', 'captureStream']) {
      assert.ok(!code(f).includes(bad), `${f} uses ${bad}`);
    }
  }
});

test('MediaPipe stays below 1.0.0, the version that started sending usage numbers to Google', () => {
  const v = code('capture/frame.js').match(/MEDIAPIPE_VERSION = '(\d+)\.(\d+)\.(\d+)'/);
  assert.ok(v, 'the version is pinned'); assert.equal(v[1], '0');
});

test('the smoothing filter gives the same numbers as its authors\' own code (1eurofilter 1.3.0)', () => {
  const f = new all.OneEuroFilter({ minCutoff: 1, beta: 0.5 }), got = [];
  for (let i = 0; i < 200; i++) { const y = f.filter(Math.sin(i / 9) + (i % 3) * 0.05, i / 30); if (i % 50 === 49) got.push(y); }
  [-0.8302211346144516, -0.9286808291913408, -0.581744999691274, 0.0560949810115528].forEach((want, i) => assert.ok(Math.abs(got[i] - want) < 1e-12));
});

test('a recording plays back through the capture path, unchanged, and the hands are named', async () => {
  const poses = [{}, { fingers: [0, 0, 0, 0, 0] }, { fingers: [0, 1, 1, 0, 0] }, { fingers: [1, 0, 0, 0, 0], thumbUp: true }].map((o) => hand(o));
  const ndjson = poses.map((lm, i) => JSON.stringify({ t: i * 33, raw: { landmarks: [lm], worldLandmarks: [], handedness: [[{ categoryName: 'Left', score: 1 }]] } })).join('\n');
  const frames = [];
  await all.createCapture({ source: 'replay', ndjson, onFrame: (f) => frames.push(f) }).start();
  assert.deepEqual(frames.map((f) => all.classifyLandmarks(f.hands[0].lm)), ['palm', 'fist', 'num2', 'thumb_up']);
  assert.deepEqual(frames[2].hands[0].lm, poses[2]);
});

test('a pack is made, checked, and refused when it hides hand points or a link', async () => {
  const pack = await all.finalizePack({ kind: 'gesture-pack', schema: 1, version: '1.0.0', grammarCompat: 'v3', grammarMin: 'v3', title: 'Spiral', licence: 'CC0-1.0', createdBucket: '2026-W53',
    bindings: [{ gesture: 'spiral', cmd: 'deeper', n: 0, sym: '🌀', centroid: Array(13).fill(0.1), what: 'spiral in' }], detectors: [], profile: { holdMs: 300 }, curve: null, sounds: null, examples: null });
  assert.equal((await all.parsePack(pack)).ok, true);
  assert.equal((await all.parsePack({ ...pack, title: 'changed' })).ok, false);
  const bad = await all.finalizePack({ ...pack, title: 'see www.example.com', examples: [{ synthetic: true, p: Array(21).fill({ x: 0, y: 0 }) }] });
  const codes = (await all.parsePack(bad)).errors.map((e) => e.code);
  assert.ok(codes.includes('pii.url') && codes.includes('examples.rawLandmarks'));
});

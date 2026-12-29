import { createCapture } from '../src/capture/index.js';
import { createTeacher } from '../src/teach.js';

const $ = (id) => document.getElementById(id);
let storage = null; try { storage = window.localStorage; } catch { /* private mode: it still works, but forgets */ }
const teacher = createTeacher({ storage });
const ctx = $('view').getContext('2d');
const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];

function say(text, why = '') { $('said').textContent = text; $('why').textContent = why; }

function draw(hands) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.lineWidth = 4; ctx.strokeStyle = '#ff8a1f'; ctx.fillStyle = '#ffd27a';
  for (const { lm } of hands) {
    const at = (i) => [(1 - lm[i].x) * w, lm[i].y * h];   // mirrored, like a mirror
    for (const b of BONES) { ctx.beginPath(); b.forEach((i, k) => (k ? ctx.lineTo(...at(i)) : ctx.moveTo(...at(i)))); ctx.stroke(); }
    lm.forEach((_, i) => { ctx.beginPath(); ctx.arc(...at(i), 5, 0, 7); ctx.fill(); });
  }
}

function list() {
  $('list').replaceChildren(...teacher.list().map((g) => {
    const li = document.createElement('li'), b = document.createElement('button');
    li.append(`${g.name} (${g.kind === 'still' ? 'hold' : 'movement'}, shown ${g.examples} time${g.examples > 1 ? 's' : ''})`, b);
    b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove ' + g.name);
    b.onclick = () => { teacher.forget(g.name); list(); };
    return li;
  }));
}

function onFrame(frame) {
  draw(frame.hands);
  const e = teacher.push(frame);
  if (!e) return;
  if (e.type === 'gesture') say(e.name, e.why);
  else { say(`Got it: ${e.name}`, e.looksLike ? `Careful, that looks a lot like "${e.looksLike}".` : `Shown ${e.examples} so far.`); list(); }
}

$('start').onclick = async () => {
  $('start').disabled = true; say('Loading the hand model…');
  try {
    await createCapture({ numHands: 1, videoSize: { width: 640, height: 480 }, onFrame }).start();
    $('start').hidden = true; $('teach').hidden = false; say('Show me your hand.');
  } catch (err) {
    $('start').disabled = false;
    say(err.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in your browser, then try again.' : 'That did not start.', err.name === 'NotAllowedError' ? '' : String(err.message || err));
  }
};
$('teach').onsubmit = (ev) => {
  ev.preventDefault();
  const kind = ev.submitter ? ev.submitter.value : 'still';
  try { teacher.record($('name').value, kind); say(kind === 'still' ? 'Hold it still…' : 'Make the movement, then stop…'); }
  catch (err) { say(err.message); }
};
list();

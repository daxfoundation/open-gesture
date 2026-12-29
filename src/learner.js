// Learns one person's gestures from what they do and what they say.
// No dependencies. The same input always gives the same model, and every decision carries a "why".
// The body of factory() is plain old-style JavaScript on purpose: it runs on old phones, in Node and in web workers.

export function factory() {
'use strict';
var VERSION = '0.1.0';
var GRAMMAR_VERSION = 'v3';
var NL = String.fromCharCode(10);
var LN = Math.log;
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }
function copy(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
function fnv(s) {
  var h = 0x811c9dc5; s = String(s);
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ('0000000' + h.toString(16)).slice(-8);
}
function short(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/* ---------------------------------------------------------------- text ---------------------------------------- */
function plain(s) {
  s = String(s == null ? '' : s).toLowerCase(); try { s = s.normalize('NFD'); } catch (e) {}
  var o = '';
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i); if (c >= 0x300 && c <= 0x36f) continue;
    var ch = s.charAt(i); o += (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ? ch : ' ';
  }
  return o.split(' ').filter(Boolean).join(' ');
}
function toks(s) { var p = plain(s); return p ? p.split(' ') : []; }

// Intent families: right, left, in (open / go deeper), out (close / back out), grab, drop, ok, pin, n1..n3.
// FR / EN / ES to start. Words are compared after plain(): lower case, accents removed, punctuation = space.
var LEX = {
  right: ['suivant', 'suivante', 'prochain', 'prochaine', 'droite', 'avance', 'avancer', 'next', 'right', 'forward',
    'siguiente', 'derecha', 'adelante', 'proximo', 'proxima'],
  left: ['precedent', 'precedente', 'gauche', 'recule', 'reculer', 'previous', 'prev', 'left', 'backward',
    'anterior', 'izquierda', 'atras'],
  'in': ['ouvre', 'ouvrir', 'ouvert', 'entre', 'entrer', 'rentre', 'plonge', 'open', 'deeper', 'enter', 'inside',
    'abri', 'abre', 'abrir', 'entra', 'entrar', 'dentro'],
  out: ['ferme', 'fermer', 'sors', 'sortir', 'ressors', 'ressortir', 'retour', 'revient', 'reviens', 'close', 'back',
    'out', 'exit', 'cerra', 'cierra', 'cerrar', 'sali', 'salir', 'volver', 'vuelve'],
  grab: ['prends', 'prendre', 'saisis', 'saisir', 'attrape', 'attraper', 'grab', 'hold', 'pick',
    'toma', 'tomar', 'agarra', 'agarrar', 'coge', 'coger'],
  drop: ['lache', 'lacher', 'depose', 'deposer', 'drop', 'release', 'suelta', 'soltar'],
  ok: ['compris', 'understood', 'entendido', 'entiendo', 'capito'],
  pin: ['epingle', 'epingler', 'pin', 'pinned']
};
var CORRECTION = ['non', 'no', 'nope', 'wrong', 'undo', 'cancel', 'oops', 'oups', 'annule', 'annuler', 'erreur',
  'mauvais', 'incorrecto', 'deshacer', 'deshaz', 'nein'];
var CONFIRM = ['oui', 'ouais', 'yes', 'yeah', 'yep', 'exact', 'exactement', 'exacto', 'voila', 'parfait', 'perfect',
  'correct', 'correcto'];
var PHRASES = [
  ['pas ca', 'correction'], ['pas celui la', 'correction'], ['pas celle la', 'correction'], ['pas celui', 'correction'],
  ['pas celle', 'correction'], ['not that', 'correction'], ['not this', 'correction'], ['eso no', 'correction'],
  ['that s right', 'confirm'], ['c est ca', 'confirm'], ['c est bon', 'confirm'], ['got it', 'ok'], ['j ai compris', 'ok'],
  ['let go', 'drop'], ['go back', 'out'], ['on revient', 'out'], ['on sort', 'out'], ['je tiens', 'grab'],
  ['va a droite', 'right'], ['va a gauche', 'left']
].map(function (p) { return [p[0].split(' '), p[1]]; });
var NEG = { pas: 1, not: 1, ne: 1, jamais: 1, never: 1, nunca: 1 };
var FILL = { a: 1, la: 1, le: 1, to: 1, the: 1, el: 1 };
var NUMS = { un: 1, une: 1, one: 1, uno: 1, una: 1, premier: 1, premiere: 1, first: 1, primero: 1, primera: 1, '1': 1,
  deux: 2, two: 2, dos: 2, deuxieme: 2, second: 2, seconde: 2, segundo: 2, segunda: 2, '2': 2,
  trois: 3, three: 3, tres: 3, troisieme: 3, third: 3, tercero: 3, tercera: 3, '3': 3 };
var ARTICLE_NUM = { un: 1, une: 1, uno: 1, una: 1 };
var NUMCTX = { ecran: 1, carte: 1, screen: 1, scream: 1, card: 1, pantalla: 1, tarjeta: 1, numero: 1, number: 1, page: 1 };
var WORD = {};
Object.keys(LEX).forEach(function (f) { LEX[f].forEach(function (w) { WORD[w] = f; }); });
CORRECTION.forEach(function (w) { WORD[w] = 'correction'; });
CONFIRM.forEach(function (w) { if (!WORD[w]) WORD[w] = 'confirm'; });

var CARD_STOP = { les: 1, des: 1, une: 1, est: 1, que: 1, qui: 1, pour: 1, pas: 1, avec: 1, dans: 1, sur: 1, the: 1, and: 1,
  you: 1, for: 1, with: 1, this: 1, that: 1, what: 1 };
function closeWord(a, b) {
  if (a === b) return true;
  var n = Math.min(a.length, b.length);
  if (n >= 5 && a.slice(0, n - 1) === b.slice(0, n - 1)) return true;
  if (n >= 6 && a.slice(0, 5) === b.slice(0, 5)) return true;
  return false;
}
function cardWords(c) {
  var ws = [].concat(c.k || [], toks(c.t || c.title || ''), toks(c.en || ''));
  var o = {}; ws.forEach(function (w) { w = plain(w).split(' ').join(''); if (w.length >= 3 && !CARD_STOP[w]) o[w] = 1; });
  return Object.keys(o);
}
// Which on-screen cards does this utterance name? cards: [{id, t, en, k:[keywords]}] (the text he is looking at).
function matchCards(text, cards) {
  var tk = toks(text).filter(function (w) { return w.length >= 3 && !CARD_STOP[w]; }), out = [], used = {};
  if (!tk.length || !cards || !cards.length) return { cards: [], used: 0 };
  cards.forEach(function (c) {
    if (!c || c.id == null) return;
    var sc = 0; cardWords(c).forEach(function (k) {
      for (var j = 0; j < tk.length; j++) if (closeWord(k, tk[j])) { sc++; used[j] = 1; break; }
    });
    if (sc) out.push({ id: String(c.id), score: sc });
  });
  out.sort(function (a, b) { return b.score - a.score || (a.id < b.id ? -1 : 1); });
  return { cards: out.slice(0, 3), used: Object.keys(used).length };
}

// [first, last] token index of a command-center phrase, else null. Place word (cent*, sent* as ASR hears it) and
// command word (comman*, comand*, contro*, kontrol*) within 3 tokens of each other, in either order.
function homeAt(tk) {
  function place(w) { return w.indexOf('cent') === 0 || w.indexOf('sent') === 0; }
  function cmd(w) { return w.indexOf('comman') === 0 || w.indexOf('comand') === 0 || w.indexOf('contro') === 0 || w.indexOf('kontrol') === 0; }
  for (var i = 0; i < tk.length; i++) for (var j = i + 1; j < tk.length && j <= i + 3; j++)
    if ((place(tk[i]) && cmd(tk[j])) || (cmd(tk[i]) && place(tk[j]))) return [i, j];
  for (var k = 0; k < tk.length; k++) if (tk[k].indexOf('commandcent') === 0 || tk[k].indexOf('commandocent') === 0) return [k, k];
  return null;
}
function detectIntent(text, opts) {
  opts = opts || {};
  var tk = toks(text), out = { text: String(text == null ? '' : text), intents: [], intent: null, cmd: null, n: 0,
    correction: false, confirm: false, negated: [], fams: [], cards: [], strength: 0, why: '' };
  if (!tk.length) { out.why = 'empty'; return out; }
  var why = [], usedN = 0, cc = homeAt(tk);
  for (var i = 0; i < tk.length; i++) {
    if (cc && i === cc[0]) {   // « centre de commande / de contrôle », « command / control center » (fuzzy, FR + EN)
      out.intents.push({ fam: 'home', at: i, word: tk.slice(cc[0], cc[1] + 1).join(' '), neg: false });
      why.push('"' + tk.slice(cc[0], cc[1] + 1).join(' ') + '" = home'); usedN += cc[1] - cc[0] + 1; i = cc[1]; continue;
    }
    var hit = null, j;
    for (var q = 0; q < PHRASES.length && !hit; q++) {
      var ph = PHRASES[q][0], ok = true;
      for (j = 0; j < ph.length; j++) if (tk[i + j] !== ph[j]) { ok = false; break; }
      if (ok) hit = { what: PHRASES[q][1], len: ph.length };
    }
    var w = tk[i];
    if (!hit && WORD[w]) hit = { what: WORD[w], len: 1 };
    if (!hit && NUMS[w]) {
      var ctx = (i > 0 && NUMCTX[tk[i - 1]]) || (i > 1 && NUMCTX[tk[i - 2]]);
      // alone, a number must end a short utterance, and un / une / uno / una (articles) never count alone ("Une ride")
      if (ctx || (tk.length <= 2 && i === tk.length - 1 && !ARTICLE_NUM[w])) hit = { what: 'n' + NUMS[w], len: 1, ctx: ctx ? 1 : 0 };
    }
    if (!hit) continue;
    var words = tk.slice(i, i + hit.len).join(' ');
    usedN += hit.len + (hit.ctx || 0);
    if (hit.what === 'correction') { out.correction = true; why.push('"' + words + '" = correction'); i += hit.len - 1; continue; }
    if (hit.what === 'confirm') { out.confirm = true; why.push('"' + words + '" = confirm'); i += hit.len - 1; continue; }
    var neg = (i > 0 && NEG[tk[i - 1]]) || (i > 1 && NEG[tk[i - 2]] && FILL[tk[i - 1]]);
    out.intents.push({ fam: hit.what, at: i, word: words, neg: !!neg });
    if (neg) { out.negated.push(hit.what); why.push('"' + words + '" negated'); }
    else why.push('"' + words + '" = ' + hit.what);
    i += hit.len - 1;
  }
  var pos = out.intents.filter(function (x) { return !x.neg; });
  if (pos.length) {
    out.intent = pos[pos.length - 1].fam;
    var fc = FAM_CMD[out.intent]; out.cmd = fc[0]; out.n = fc[1];
  }
  if (out.negated.length && !pos.length) out.correction = true;
  var mc = matchCards(text, opts.cards);
  out.cards = mc.cards.map(function (c) { return c.id; });
  if (out.cards.length) why.push('names card ' + out.cards.join(', '));
  out.strength = r2(clamp((usedN + mc.used) * 2 / tk.length, 0, 1));
  out.fams = []; pos.forEach(function (x) { if (out.fams.indexOf(x.fam) < 0) out.fams.push(x.fam); });
  out.why = why.length ? why.join('; ') + ' (strength ' + out.strength + ')' : 'no command words';
  return out;
}

/* ---------------------------------------------------------------- gestures ------------------------------------- */
var CMD_FAM = { right: 'right', left: 'left', open: 'in', deeper: 'in', close: 'out', back: 'out', grab: 'grab',
  drop: 'drop', ok: 'ok', pin: 'pin', home: 'home' };
var FAM_CMD = { right: ['right', 0], left: ['left', 0], 'in': ['open', 0], out: ['close', 0], grab: ['grab', 0],
  drop: ['drop', 0], ok: ['ok', 0], pin: ['pin', 0], home: ['home', 0], n1: ['num', 1], n2: ['num', 2], n3: ['num', 3] };
var INVERSE = { right: 'left', left: 'right', 'in': 'out', out: 'in', grab: 'drop', drop: 'grab' };
function famOf(cmd, n) {
  cmd = String(cmd == null ? '' : cmd);
  if (cmd.indexOf('media:') === 0) cmd = cmd.slice(6);
  if (cmd.indexOf('card_') === 0 || cmd.indexOf('screen_') === 0) return 'n' + cmd.split('_')[1];
  if (cmd === 'num') return 'n' + (n || 1);
  if (cmd.slice(0, 3) === 'num' && cmd.length > 3) return 'n' + cmd.slice(3);
  return CMD_FAM[cmd] || cmd || null;
}

// Feature vector: compact numbers derived from 21 hand landmarks, never images. Index -> name and weight:
var FEAT = ['roll', 'dx', 'pull', 'spread', 'two', 'thumb', 'index', 'middle', 'ring', 'pinky', 'thumbUp', 'hold', 'grab'];
var WEIGHT = [1.5, 1, 1.2, 1.2, 1.5, 0.8, 1, 1, 1, 1, 0.8, 0.3, 1];
var OPEN5 = [1, 1, 1, 1, 1];
function vec(o, fingers) {
  var v = [o.roll || 0, o.dx || 0, o.pull || 0, o.spread || 0, o.two || 0].concat(fingers || OPEN5);
  v.push(o.thumbUp || 0, o.hold == null ? 0.5 : o.hold, o.grab || 0); return v;
}
// The gestures it knows before anybody teaches it anything.
var GESTURES = {
  none: { cmd: null, sym: '', c: vec({}), what: 'no gesture (idle hand)' },
  twist_r: { cmd: 'right', sym: '↻', c: vec({ roll: 1, dx: 0.3, hold: 0.3 }), what: 'open palm tilted right' },
  twist_l: { cmd: 'left', sym: '↺', c: vec({ roll: -1, dx: -0.3, hold: 0.3 }), what: 'open palm tilted left' },
  pull: { cmd: 'deeper', sym: '🫴', c: vec({ pull: 1.2, hold: 0.2 }), what: 'open palm pulled toward you' },
  push: { cmd: 'back', sym: '🫸', c: vec({ pull: -1.2, hold: 0.2 }), what: 'open palm pushed away' },
  spread: { cmd: 'open', sym: '👐', c: vec({ two: 1, spread: 1.2, hold: 0.2 }), what: 'two hands moving apart' },
  pinch: { cmd: 'close', sym: '🙏', c: vec({ two: 1, spread: -1.2, hold: 0.2 }), what: 'two hands coming together' },
  fist: { cmd: 'grab', sym: '✊', c: vec({ hold: 0.4 }, [0, 0, 0, 0, 0]), what: 'fist' },
  palm: { cmd: 'drop', sym: '✋', c: vec({ grab: 1, hold: 0.3 }), what: 'open palm while holding' },
  num1: { cmd: 'num', n: 1, sym: '☝️', c: vec({ hold: 0.4 }, [0, 1, 0, 0, 0]), what: 'one finger' },
  num2: { cmd: 'num', n: 2, sym: '✌️', c: vec({ hold: 0.4 }, [0, 1, 1, 0, 0]), what: 'two fingers' },
  num3: { cmd: 'num', n: 3, sym: '🤟', c: vec({ hold: 0.4 }, [0, 1, 1, 1, 0]), what: 'three fingers' },
  vulcan: { cmd: 'pin', sym: '🖖', nc: 1, c: vec({ hold: 0.5 }, [1, 1, 1, 1, 1]), what: 'Vulcan salute: index+middle together, ring+pinky together, gap between, thumb out' },
  thumb_up: { cmd: 'ok', sym: '👍', c: vec({ thumbUp: 1, hold: 0.4 }, [1, 0, 0, 0, 0]), what: 'thumb up' },
  thumb_down: { cmd: 'close', sym: '👎', c: vec({ thumbUp: -1, hold: 0.4 }, [1, 0, 0, 0, 0]), what: 'thumb down' }
};
// The centroid classifier's classes. vulcan carries nc:1 (detected from landmarks via classifyLandmarks, not by
// nearest-centroid: it occupies the same feature-vector region as an open hand, so it is not a centroid class).
var CLASSES = Object.keys(GESTURES).filter(function (c) { return !GESTURES[c].nc; });
function ruleGesture(cmd, n, sym) {
  cmd = String(cmd || ''); if (cmd.indexOf('media:') === 0) cmd = cmd.slice(6);
  if (GESTURES[cmd]) return cmd;
  if (cmd === 'right') return 'twist_r';
  if (cmd === 'left') return 'twist_l';
  if (cmd === 'deeper') return 'pull';
  if (cmd === 'back') return 'push';
  if (cmd === 'open') return 'spread';
  if (cmd === 'close') return sym === '👎' ? 'thumb_down' : 'pinch';
  if (cmd === 'grab') return 'fist';
  if (cmd === 'drop') return 'palm';
  if (cmd === 'ok') return 'thumb_up';
  if (cmd === 'pin') return 'vulcan';
  var f = famOf(cmd, n);
  if (f === 'n1' || f === 'n2' || f === 'n3') return 'num' + f.slice(1);
  return null;
}
function famOfGesture(g) { var G = GESTURES[g]; return G && G.cmd ? famOf(G.cmd, G.n) : null; }
// Which gesture did the person most likely mean, given the family they named and what the hands were doing?
function intendedGesture(fam, f) {
  var two = f && f[4] > 0.5;
  if (!f && (fam === 'in' || fam === 'out')) return null;   // one hand or two? unknown without features (legacy rows)
  switch (fam) {
    case 'right': return 'twist_r';
    case 'left': return 'twist_l';
    case 'in': return two ? 'spread' : 'pull';
    case 'out': return two ? 'pinch' : (f && f[10] < -0.4 ? 'thumb_down' : 'push');
    case 'grab': return 'fist';
    case 'drop': return 'palm';
    case 'ok': return 'thumb_up';
    case 'pin': return 'vulcan';
    case 'n1': return 'num1';
    case 'n2': return 'num2';
    case 'n3': return 'num3';
  }
  return null;
}

/* ---------------------------------------------------------------- v3 landmark classifier ---------------------- */
// One hand's 21 MediaPipe landmarks -> a v3 gesture name (static pose). MediaPipe 21-point index order is fixed:
// 0 wrist; 1-4 thumb (cmc,mcp,ip,tip); 5-8 index; 9-12 middle; 13-16 ring; 17-20 pinky (each mcp,pip,dip,tip).
// Grammar v3 rules enforced here: an open palm (4 extended fingers) is NEVER a number (numbers are 1-3 only); a
// Vulcan salute (index+middle together, ring+pinky together, a gap between middle and ring, thumb out) = pin.
function lmDist(lm, i, j) { var a = lm[i], b = lm[j]; return Math.hypot(a.x - b.x, a.y - b.y); }
function fingerState(lm) {
  var e = { thumb: lmDist(lm, 4, 17) > lmDist(lm, 3, 17) * 1.05,
    index: lmDist(lm, 8, 0) > lmDist(lm, 6, 0) * 1.1,
    middle: lmDist(lm, 12, 0) > lmDist(lm, 10, 0) * 1.1,
    ring: lmDist(lm, 16, 0) > lmDist(lm, 14, 0) * 1.1,
    pinky: lmDist(lm, 20, 0) > lmDist(lm, 18, 0) * 1.1 };
  e.n = (e.index ? 1 : 0) + (e.middle ? 1 : 0) + (e.ring ? 1 : 0) + (e.pinky ? 1 : 0);
  e.thumbUp = lm[4].y < lm[5].y - lmDist(lm, 0, 9) * 0.15;   // thumb tip above the index knuckle (image y grows down)
  return e;
}
// Returns: vulcan|palm|fist|thumb_up|num1|num2|num3|none. Never num for 4+ fingers; a palm while holding is a drop.
function classifyLandmarks(lm) {
  if (!lm || lm.length < 21) return 'none';
  var e = fingerState(lm);
  if (e.n === 4) {
    var gim = lmDist(lm, 8, 12), gmr = lmDist(lm, 12, 16), grp = lmDist(lm, 16, 20);
    if (e.thumb && gmr > gim * 1.5 && gmr > grp * 1.5) return 'vulcan';   // Vulcan salute -> pin
    return 'palm';   // open palm -> drop; NEVER 4 or 5
  }
  if (e.n === 0) return e.thumb && e.thumbUp ? 'thumb_up' : 'fist';
  if (e.index && !e.middle && !e.ring && !e.pinky) return 'num1';
  if (e.index && e.middle && !e.ring && !e.pinky) return 'num2';
  if (e.index && e.middle && e.ring && !e.pinky) return 'num3';
  return 'none';
}

/* ---------------------------------------------------------------- features ------------------------------------- */
// Tracker: landmarks in, one feature vector per frame out. hands: [{lm:[21 {x,y}], cat?, score?}] in raw camera
// coordinates (front camera: mirror = true, so the person's right is +x, like the remote's mx()).
function Tracker(mirror) {
  this.m = mirror !== false; this.a = null; this.sz = []; this.px = []; this.pr = []; this.pose = null; this.poseAt = 0;
  this.last = { t: 0, n: 0, f: null, raw: null };
}
function trim(a, t, ms) { while (a.length && t - a[0].t > ms) a.shift(); }
function signedRatio(arr, now, base) {
  var lo = Infinity, hi = 0; arr.forEach(function (p) { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; });
  if (!(lo > 0) || !(now > 0)) return { v: 0, r: 1 };
  var g = LN(now / lo), s = LN(hi / now);
  return g >= s ? { v: g / LN(base), r: now / lo } : { v: -s / LN(base), r: -hi / now };
}
Tracker.prototype.push = function (t, hands, ctx) {
  var m = this.m, self = this;
  hands = (hands || []).filter(function (h) { return h && h.lm && h.lm.length >= 21; });
  if (!hands.length) {
    this.a = null; this.sz.length = 0; this.px.length = 0; this.pr.length = 0; this.pose = null;
    this.last = { t: t, n: 0, f: null, raw: null }; return this.last;
  }
  function X(p) { return m ? 1 - p.x : p.x; }
  var lm = hands[0].lm;
  function d(i, j) { return Math.hypot(X(lm[i]) - X(lm[j]), lm[i].y - lm[j].y); }
  function palmX(L) { var s = 0; [0, 5, 9, 13, 17].forEach(function (i) { s += X(L[i]); }); return s / 5; }
  function palmY(L) { var s = 0; [0, 5, 9, 13, 17].forEach(function (i) { s += L[i].y; }); return s / 5; }
  var roll = Math.atan2(X(lm[9]) - X(lm[0]), lm[0].y - lm[9].y) * 180 / Math.PI;
  this.a = this.a == null ? roll : this.a + (roll - this.a) * 0.35;
  var size = d(0, 9) + d(5, 17), cx = palmX(lm);
  this.sz.push({ t: t, v: size }); trim(this.sz, t, 500);
  this.px.push({ t: t, v: cx }); trim(this.px, t, 500);
  var pull = this.sz.length >= 2 ? signedRatio(this.sz, size, 1.3) : { v: 0, r: 1 };
  var dx = this.px.length >= 2 ? (cx - this.px[0].v) / 0.15 : 0;
  var spread = { v: 0, r: 1 }, two = hands.length >= 2 ? 1 : 0;
  if (two) {
    var b = hands[1].lm, dd = Math.hypot(cx - palmX(b), palmY(lm) - palmY(b));
    this.pr.push({ t: t, v: dd }); trim(this.pr, t, 450);
    if (this.pr.length >= 2) spread = signedRatio(this.pr, dd, 1.35);
  } else this.pr.length = 0;
  function ext(tip, pip) { return clamp((d(tip, 0) / Math.max(d(pip, 0), 1e-6) - 1) / 0.35, 0, 1); }
  var fing = [clamp((d(4, 17) / Math.max(d(3, 17), 1e-6) - 1) / 0.25, 0, 1), ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
  var thumbUp = clamp((lm[5].y - lm[4].y) / (size / 2 + 1e-6), -1, 1);
  var moved = !this.pose || fing.some(function (v, i) { return Math.abs(v - self.pose[i]) > 0.25; });
  if (moved) this.poseAt = t;
  this.pose = fing;
  var hold = clamp((t - this.poseAt) / 1000, 0, 1.5);
  var f = [clamp(this.a / 45, -2, 2), clamp(dx, -2, 2), clamp(pull.v, -2, 2), clamp(spread.v, -2, 2), two]
    .concat(fing, [thumbUp, hold, ctx && ctx.grab ? 1 : 0]).map(r2);
  this.last = { t: t, n: hands.length, f: f,
    raw: { roll: r2(this.a), pullR: r3(pull.r), spreadR: r3(spread.r), holdMs: Math.round(t - this.poseAt) } };
  return this.last;
};
function featuresOf(frames, opts) {
  var tr = new Tracker(!(opts && opts.mirror === false)), out = [];
  (frames || []).forEach(function (fr) { out.push(tr.push(fr.t, fr.hands, fr.ctx)); });
  return out;
}

/* ---------------------------------------------------------------- model ---------------------------------------- */
function dist(a, b) { var s = 0; for (var i = 0; i < FEAT.length; i++) { var d = (a[i] - b[i]) * WEIGHT[i]; s += d * d; } return Math.sqrt(s); }
var PRIOR_W = 1.5, SIGMA = 0.35;
// Nearest centroid; each person's centroid = their labelled examples, shrunk toward the default grammar (PRIOR_W).
function fit(examples, skip) {
  var sums = {}, wsum = {};
  CLASSES.forEach(function (c) { sums[c] = GESTURES[c].c.map(function (v) { return v * PRIOR_W; }); wsum[c] = PRIOR_W; });
  (examples || []).forEach(function (e) {
    if (e === skip || !sums[e.y] || !e.f) return;
    var w = e.w == null ? 1 : e.w;
    for (var i = 0; i < FEAT.length; i++) sums[e.y][i] += (e.f[i] || 0) * w;
    wsum[e.y] += w;
  });
  var cen = {}; CLASSES.forEach(function (c) { cen[c] = sums[c].map(function (v) { return v / wsum[c]; }); });
  return { cen: cen, n: wsum };
}
function classifyWith(model, f) {
  var ds = CLASSES.map(function (c) { return { c: c, d: dist(f, model.cen[c]) }; });
  ds.sort(function (a, b) { return a.d - b.d || (a.c < b.c ? -1 : 1); });
  var z = 0, ps = ds.map(function (x) { var p = Math.exp(-x.d * x.d / (2 * SIGMA * SIGMA)); z += p; return p; });
  var conf = z > 0 ? ps[0] / z : 0;
  var top = ds[0], nx = ds[1];
  return { top: top.c, conf: r3(conf), margin: r3(nx.d - top.d), d: r3(top.d),
    runner: nx.c, why: 'nearest ' + top.c + ' d=' + r2(top.d) + ' (' + r2(model.n[top.c] - PRIOR_W) + ' ex) vs ' + nx.c + ' d=' + r2(nx.d) };
}
// Accuracy on a held-out slice (25 % of labelled examples by a stable hash) when it has >= 4 items, else leave-one-out.
function holdoutOf(e) { return parseInt(fnv(e.t + '|' + e.y).slice(-1), 16) < 4; }
function evaluate(train, evalSet) {
  if (!evalSet.length) return { acc: null, n: 0, mode: 'none' };
  var ho = evalSet.filter(holdoutOf), ok = 0;
  if (ho.length >= 4) {
    var m = fit(train.filter(function (e) { return !holdoutOf(e); }));
    ho.forEach(function (e) { if (classifyWith(m, e.f).top === e.y) ok++; });
    return { acc: ok / ho.length, n: ho.length, mode: 'holdout' };
  }
  evalSet.forEach(function (e) { if (classifyWith(fit(train, e), e.f).top === e.y) ok++; });
  return { acc: ok / evalSet.length, n: evalSet.length, mode: 'leave-one-out' };
}

/* ---------------------------------------------------------------- thresholds ----------------------------------- */
var TH_PRIOR_W = 1.5;
var DEFAULTS = { twistAmp: 45, twistGain: 1.6, pullRatio: 1.3, spreadRatio: 1.35, spreadMin: 0.07, holdMs: 300, coolMs: 800, oppMs: 0,
  pointHoldMs: 150, pointMinGapMs: 600, pointDeadZone: 0.06, swipeTh: 0.18, swipeMs: 250, spreadMs: 400, motionQuietMs: 600 };
var BOUNDS = { twistAmp: [12, 75], twistGain: [1, 4], pullRatio: [1.1, 1.6], spreadRatio: [1.12, 1.7], spreadMin: [0.03, 0.12],
  holdMs: [150, 700], coolMs: [500, 1800], oppMs: [0, 1600],
  pointHoldMs: [80, 400], pointMinGapMs: [300, 1200], pointDeadZone: [0.03, 0.12], swipeTh: [0.1, 0.35], swipeMs: [120, 500],
  spreadMs: [200, 800], motionQuietMs: [300, 1200],
  rearmAbsentMs: [120, 500], rearmElapsedMs: [500, 2500] };
var PROFILES = {};   // add your own: { name: { holdMs: 200 } }
function profileThresholds(name) {
  var o = copy(DEFAULTS), p = PROFILES[name];
  if (p) Object.keys(p).forEach(function (k) { o[k] = BOUNDS[k] ? r2(clamp(p[k], BOUNDS[k][0], BOUNDS[k][1])) : p[k]; });
  return o;
}
var PRIORS = {
  'default': { th: {}, why: {} }
};
function derive(th) {
  var o = copy(th); o.twistDead = r2(th.twistAmp / 3); o.twistSpan = r2(th.twistAmp * 2 / 3); return o;
}
// What the shipped rules would do with this window, under thresholds th (used to guard threshold updates).
function simRule(th, f) {
  if (!f) return 'none';
  if (f[4] > 0.5) {
    var sr = Math.exp(Math.abs(f[3]) * LN(1.35));
    return sr > th.spreadRatio ? (f[3] > 0 ? 'spread' : 'pinch') : 'none';
  }
  var open = f[6] + f[7] + f[8] + f[9] > 3;
  if (open) {
    var pr = Math.exp(Math.abs(f[2]) * LN(1.3));
    if (pr > th.pullRatio) return f[2] > 0 ? 'pull' : 'push';
    var r = Math.abs(f[0]) * 45, dz = th.twistAmp / 3, span = th.twistAmp * 2 / 3;
    var rate = r > dz ? Math.min(1, (r - dz) / span) * th.twistGain : 0;
    if (rate >= 0.67) return f[0] > 0 ? 'twist_r' : 'twist_l';   // fires within ~1.5 s of holding that roll
    if (f[12] > 0.5 && f[11] * 1000 >= Math.min(250, th.holdMs)) return 'palm';
    return 'none';
  }
  if (f[11] * 1000 < th.holdMs) return 'none';
  var s = f[6] + f[7] + f[8] + f[9];
  if (s < 0.5) return f[5] > 0.5 ? (f[10] > 0.4 ? 'thumb_up' : f[10] < -0.4 ? 'thumb_down' : 'none') : (f[12] > 0.5 ? 'none' : 'fist');
  if (f[6] > 0.5 && f[7] < 0.5 && f[8] < 0.5 && f[9] < 0.5) return 'num1';
  if (f[6] > 0.5 && f[7] > 0.5 && f[8] < 0.5 && f[9] < 0.5) return 'num2';
  if (f[6] > 0.5 && f[7] > 0.5 && f[8] > 0.5 && f[9] < 0.5) return 'num3';
  return 'none';
}

/* ---------------------------------------------------------------- point-nav + swipe --------------------------- */
function indexDir(lm) {
  var dx = -(lm[8].x - lm[5].x);
  var dy = lm[8].y - lm[5].y;
  if (Math.hypot(dx, dy) < DEFAULTS.pointDeadZone) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy < 0 ? 'up' : 'down';
}
function isPointingAtCamera(lm) {
  if (lm[12].y <= lm[10].y || lm[16].y <= lm[14].y || lm[20].y <= lm[18].y) return false;
  var handSize = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y) || 0.1;
  var len2d = Math.hypot(lm[8].x - lm[5].x, lm[8].y - lm[5].y);
  if (len2d >= handSize * 0.35) return false;
  if (lm[8].y > lm[6].y + 0.03) return false;   // index curled down = not at-camera
  return (lm[8].z - lm[5].z) < 0.03;             // tip not behind MCP in depth
}
function pickSwipe(dR, dL, th) {
  var d = Math.abs(dR) >= Math.abs(dL) ? dR : dL;
  if (Math.abs(d) < th) return null;
  return d > 0 ? 'right' : 'left';
}

/* ---------------------------------------------------------------- alignment ------------------------------------ */
var ALIGN = { window: 2500, correctionMs: 3000, minStrength: 0.5, minEvidence: 0.12 };
// How far f lies from idle toward gesture g's default centroid (0 = idle, 1 = textbook gesture).
function evidence(f, g) {
  var c = GESTURES[g] && GESTURES[g].c, n = GESTURES.none.c; if (!c || !f) return 0;
  var num = 0, den = 0;
  for (var i = 0; i < FEAT.length; i++) { if (i === 11) continue; var w = WEIGHT[i] * WEIGHT[i], dc = c[i] - n[i]; num += w * (f[i] - n[i]) * dc; den += w * dc * dc; }
  return den > 0 ? r2(num / den) : 0;
}
function pickFrame(frames, fam) {
  var best = null;
  frames.forEach(function (fr) {
    var g = intendedGesture(fam, fr.f), ev = evidence(fr.f, g);
    if (!best || ev >= best.ev) best = { fr: fr, g: g, ev: ev };
  });
  return best;
}
function speechIntentOf(ev) { return ev.it || (ev.it = detectIntent(ev.text, { cards: ev.cardsList })); }
// One aligned row for the action at events[i]. events: sorted by t, kinds frame-features|gesture|speech|action|undo|correction.
function alignOne(events, i, opts) {
  opts = opts || {};
  var W = opts.window || ALIGN.window, C = opts.correctionMs || ALIGN.correctionMs, minS = opts.minStrength == null ? ALIGN.minStrength : opts.minStrength;
  var A = events[i], fam = famOf(A.a, A.n), via = A.via || 'hand', hand = via === 'hand' || via === 'learned';
  var row = { t: A.t, row: hand ? 'hand' : via, gesture: A.g || null, rule: A.rule || null, src: hand ? (via === 'learned' ? 'learned' : 'rule') : null,
    action: A.a, n: A.n || 0, fam: fam, via: via, speech: null, dt: null, intent: null, strength: null, intended: null,
    intendedGesture: null, correct: null, label: 'none', cards: [], f: A.f || null, why: '' };
  var j, e, sp = null, undo = null, redo = null, corr = null;
  // speech within +-W (for a voice action, the utterance that triggered it)
  for (j = 0; j < events.length; j++) {
    e = events[j]; if (e.kind !== 'speech' || Math.abs(e.t - A.t) > W) continue;
    var it = speechIntentOf(e);
    var better = !sp || (it.intent ? 1 : 0) > (sp.it.intent ? 1 : 0) ||
      ((it.intent ? 1 : 0) === (sp.it.intent ? 1 : 0) && Math.abs(e.t - A.t) < Math.abs(sp.e.t - A.t));
    if (better) sp = { e: e, it: it };
    if (it.correction && e.t >= A.t && e.t - A.t <= C) corr = { e: e, it: it };
  }
  if (sp) { row.speech = short(sp.e.text, 240); row.dt = sp.e.t - A.t; row.intent = sp.it.intent; row.strength = sp.it.strength; row.cards = sp.it.cards; }
  if (!hand) {
    // voice / tap: did the hand try first and get missed? (frames with a hand, and no hand action, in [t-W, t])
    var handAct = null, frames = [];
    for (j = 0; j < events.length; j++) {
      e = events[j];
      if (e.t < A.t - W || e.t > A.t) continue;
      if (e.kind === 'action' && e !== A && (e.via === 'hand' || e.via === 'learned')) handAct = e;
      if (e.kind === 'frame-features' && e.f) frames.push(e);
    }
    if (handAct) { row.why = 'follows hand ' + handAct.a + ' ' + (A.t - handAct.t) + ' ms earlier (scored on that row)'; return row; }
    if (!frames.length) { row.why = via + ' action, no hand in view'; return row; }
    var pk = pickFrame(frames, fam);
    row.f = pk.fr.f; row.intended = fam; row.intendedGesture = pk.g;
    if (!pk.g) { row.why = via + ' ' + fam + ': no gesture for this command'; return row; }
    if (pk.ev < (opts.minEvidence || ALIGN.minEvidence)) {
      row.label = 'none'; row.why = 'hand in view but no ' + pk.g + ' motion (evidence ' + pk.ev + ')'; return row;
    }
    row.correct = false; row.label = 'missed'; row.missed = true;
    row.why = 'missed ' + pk.g + ': you did it by ' + via + '; frame ' + (pk.fr.t - A.t) + ' ms is ' + Math.round(pk.ev * 100) + ' % of the way to a textbook ' + pk.g;
    return row;
  }
  // hand: undo (explicit, or the inverse done by voice/tap) and a redo after it
  for (j = 0; j < events.length; j++) {
    e = events[j]; if (e.t < A.t || e.t - A.t > C || e === A) continue;
    if (e.kind === 'undo' && (e.of == null || e.of === A.t)) { if (!undo) undo = e; }
    else if (e.kind === 'action' && e.via !== 'hand' && e.via !== 'learned') {
      var ef = famOf(e.a, e.n);
      if (!undo && INVERSE[fam] === ef) undo = e;
      else if (undo && e.t >= undo.t && !redo && e !== undo) redo = e;
    } else if (e.kind === 'action' && e.t > A.t && (e.via === 'hand' || e.via === 'learned') && !undo) break;
    else if (e.kind === 'correction' && !corr) corr = { e: e, it: detectIntent(e.text || '') };
  }
  if (corr && events.some(function (x) { return x.kind === 'action' && x !== A && (x.via === 'hand' || x.via === 'learned') && x.t > A.t && x.t < corr.e.t; })) corr = null;
  if (undo || corr) {
    var intended = corr && corr.it.intent && corr.it.intent !== fam ? corr.it.intent : redo ? famOf(redo.a, redo.n) : null;
    row.correct = false; row.label = corr ? 'correction' : 'undo'; row.intended = intended;
    row.intendedGesture = intended ? intendedGesture(intended, row.f) : 'none';
    row.why = (corr ? 'you said "' + short(corr.e.text, 40) + '"' : 'undone by ' + (undo.kind === 'undo' ? 'undo' : undo.via + ' ' + undo.a)) +
      ' within ' + ((corr ? corr.e.t : undo.t) - A.t) + ' ms' + (intended ? '; you wanted ' + intended : '; intent unknown');
    return row;
  }
  if (sp && sp.it.intents.length) {
    if (sp.it.strength < minS) { row.why = 'speech too long or ambient to trust (strength ' + sp.it.strength + ')'; return row; }
    if (sp.it.fams.indexOf(fam) >= 0) { row.correct = true; row.label = 'confirm'; row.intended = fam; row.intendedGesture = row.gesture;
      row.why = 'you said "' + short(sp.e.text, 40) + '" ' + row.dt + ' ms from it: confirmed'; return row; }
    // one utterance blames one gesture: the hand action nearest to it, or any within 1 s of it
    var near = null;
    events.forEach(function (x) { if (x.kind === 'action' && (x.via === 'hand' || x.via === 'learned') && Math.abs(x.t - sp.e.t) <= W && (!near || Math.abs(x.t - sp.e.t) < Math.abs(near.t - sp.e.t))) near = x; });
    if (near !== A && Math.abs(row.dt) > 1000) { row.why = 'speech "' + short(sp.e.text, 40) + '" is about a nearer gesture'; return row; }
    if (sp.it.negated.indexOf(fam) >= 0 && !sp.it.intent) { row.correct = false; row.label = 'speech'; row.intendedGesture = 'none';
      row.why = 'you said not ' + fam; return row; }
    if (sp.it.intent) {
      // "je tiens" while the system dropped: the stated inverse of what happened is the best guess, else the last intent
      var want = INVERSE[fam] && sp.it.fams.indexOf(INVERSE[fam]) >= 0 ? INVERSE[fam] : sp.it.intent;
      row.correct = false; row.label = 'speech'; row.intended = want; row.intendedGesture = intendedGesture(want, row.f);
      row.why = 'system did ' + fam + ' but you said "' + short(sp.e.text, 40) + '" (' + want + ') ' + row.dt + ' ms from it'; return row; }
  }
  row.why = sp ? 'speech without a command' : 'no speech, no undo: unlabelled';
  return row;
}
function sortEv(events) { return events.slice().sort(function (a, b) { return a.t - b.t; }); }
// Pure batch alignment of an event stream -> dataset rows (one per action, plus spoken intents nothing acted on).
function align(events, opts) {
  var ev = sortEv(events || []), rows = [];
  ev.forEach(function (e, i) { if (e.kind === 'action') rows.push(alignOne(ev, i, opts)); });
  var W = (opts && opts.window) || ALIGN.window;
  ev.forEach(function (e) {
    if (e.kind !== 'speech') return;
    var it = speechIntentOf(e); if (!it.intent || it.strength < ((opts && opts.minStrength) || ALIGN.minStrength)) return;
    var near = ev.some(function (a) { return a.kind === 'action' && Math.abs(a.t - e.t) <= W; });
    if (!near) rows.push({ t: e.t, row: 'speech', gesture: null, action: null, speech: short(e.text, 240), intent: it.intent, strength: it.strength,
      intended: it.intent, correct: null, label: 'unacted', cards: it.cards, f: null, why: 'said ' + it.intent + ', nothing happened within ' + W + ' ms' });
  });
  rows.sort(function (a, b) { return a.t - b.t; });
  return rows;
}
function toNDJSON(rows) { return (rows || []).map(function (r) { return JSON.stringify(r); }).join(NL) + (rows && rows.length ? NL : ''); }

/* ---------------------------------------------------------------- learner -------------------------------------- */
function createLearner(opts) {
  opts = opts || {};
  var now = opts.now || function () { return Date.now(); };
  var person = String(opts.person || 'anon'), pid = fnv(person) + fnv('x' + person).slice(0, 4);
  var key = 'gesture-learn:v1:' + pid, store = opts.storage || null;
  var prior = PRIORS[opts.prior] || PRIORS['default'];
  var AL = { window: opts.window || prior.window || ALIGN.window, correctionMs: opts.correctionMs || ALIGN.correctionMs,
    minStrength: opts.minStrength == null ? ALIGN.minStrength : opts.minStrength, minEvidence: ALIGN.minEvidence };
  var dedupeMs = opts.dedupeMs == null ? 2500 : opts.dedupeMs, snapshotMs = opts.snapshotMs || 60000;
  var base = copy(DEFAULTS); Object.keys(prior.th).forEach(function (k) { base[k] = prior.th[k]; });
  var S = null;
  function fresh() {
    return { v: 1, pid: pid, prior: opts.prior || 'default', th: copy(base), why: copy(prior.why), obs: { twist: [], pull: [], spread: [], hold: [] },
      ex: [], pseudo: [], pool: [], rows: [], hist: [], conf: {}, acc: null, accN: 0, accMode: '', rounds: 0, bounces: [], sentT: 0 };
  }
  try { var raw = store && store.getItem(key); if (raw) { S = JSON.parse(raw); if (!S || S.v !== 1) S = null; } } catch (e) { S = null; }
  if (!S) S = fresh();
  var tracker = new Tracker(opts.mirror !== false), ring = [], settled = {}, lastFrameT = 0, idleAt = 0, lastSave = 0, dirty = false;
  var model = null, rescueStreak = null, lastRescueT = 0, lastSnapT = 0, listeners = [];
  if (typeof opts.onChange === 'function') listeners.push(opts.onChange);
  function changed() { dirty = true; model = null; var st = stats(); listeners.forEach(function (fn) { try { fn(st); } catch (e) {} }); }
  function M() { return model || (model = fit(S.ex.filter(function (e) { return e.on; }).concat(S.pseudo))); }
  function ev(e) { ring.push(e); var cut = (e.t || 0) - 60000; while (ring.length && ring[0].t < cut) ring.shift(); if (ring.length > 4000) ring.shift(); return e; }
  function lastHand(t) {
    for (var i = ring.length - 1; i >= 0; i--) { var e = ring[i]; if (e.kind === 'action' && (e.via === 'hand' || e.via === 'learned') && e.t <= t) return e; }
    return null;
  }
  function lastAction(t) { for (var i = ring.length - 1; i >= 0; i--) if (ring[i].kind === 'action' && ring[i].t <= t) return ring[i]; return null; }
  function cards() { try { return typeof opts.cards === 'function' ? opts.cards() : opts.cards || []; } catch (e) { return []; } }
  function personal(c) { var n = 0; S.ex.forEach(function (e) { if (e.on && e.y === c) n++; }); return n; }

  /* frames: features every frame (cheap), a sample every 200 ms into the ring, an idle sample every 3 s */
  function frame(t, hands, ctx) {
    t = t || now();
    var r = tracker.push(t, hands, ctx);
    if (r.f && t - lastFrameT >= 200) { lastFrameT = t; ev({ t: t, kind: 'frame-features', f: r.f, h: r.n }); }
    if (r.f && t - idleAt >= 3000) { idleAt = t; S.pendingIdle = (S.pendingIdle || []).concat([{ t: t, f: r.f }]).slice(-20); }
    settle(t);
    return r;
  }
  function features() { return tracker.last; }

  /* the remote's rule fired: guard / override / record. Returns {ok, cmd, n, sym, g, src, why}. */
  function gesture(t, cmd, n, sym, conf) {
    t = t || now();
    var g = ruleGesture(cmd, n, sym), fam = famOf(cmd, n), f = tracker.last.f, th = S.th;
    var d = { ok: true, cmd: cmd, n: n || 0, sym: sym, g: g, rule: g, src: 'rule', why: 'rule ' + (g || cmd) };
    var lh = lastHand(t);
    if (th.oppMs && (fam === 'in' || fam === 'out') && lh && INVERSE[famOf(lh.a, lh.n)] === fam && t - lh.t < th.oppMs) {
      d.ok = false; d.why = 'return stroke: ' + fam + ' ' + (t - lh.t) + ' ms after ' + famOf(lh.a, lh.n) + ' (guard ' + th.oppMs + ' ms; ' + (S.why.oppMs || '') + ')';
    } else if (f && g) {
      var c = classifyWith(M(), f);
      if (c.top !== g && c.top !== 'none' && (S.conf[g + '>' + c.top] || 0) >= 2 && c.conf >= 0.7) {
        var G = GESTURES[c.top];
        d = { ok: true, cmd: G.cmd, n: G.n || 0, sym: G.sym, g: c.top, rule: g, src: 'learned',
          why: 'rule said ' + g + '; you corrected ' + g + ' to ' + c.top + ' ' + S.conf[g + '>' + c.top] + ' times; ' + c.why + ' conf ' + c.conf };
      } else if (c.top === 'none' && (S.conf[g + '>none'] || 0) >= 2 && c.conf >= 0.85) {
        d.ok = false; d.why = 'you undid ' + g + ' here ' + S.conf[g + '>none'] + ' times; ' + c.why + ' conf ' + c.conf;
      }
    }
    ev({ t: t, kind: 'gesture', g: d.g, rule: g, src: d.src, ok: d.ok, conf: r2(conf || 0), f: f, why: d.why });
    return d;
  }
  /* nothing fired: does this person's learned gesture match, steadily, for 250 ms? */
  function rescue(t, ctx) {
    t = t || now();
    var f = tracker.last.f; if (!f || t - tracker.last.t > 200) { rescueStreak = null; return null; }
    var la = lastAction(t); if (la && t - la.t < S.th.coolMs) return null;
    if (t - lastRescueT < 100) return null; lastRescueT = t;
    var c = classifyWith(M(), f);
    if (c.top === 'none' || personal(c.top) < 3 || c.conf < 0.8 || c.margin < 0.1) { rescueStreak = null; return null; }
    if (!rescueStreak || rescueStreak.g !== c.top) { rescueStreak = { g: c.top, t0: t }; return null; }
    if (t - rescueStreak.t0 < 250) return null;
    rescueStreak = null;
    var G = GESTURES[c.top];
    return { ok: true, g: c.top, rule: null, cmd: G.cmd, n: G.n || 0, sym: G.sym, conf: c.conf, src: 'learned',
      why: 'no rule fired; your ' + c.top + ' (' + personal(c.top) + ' examples): ' + c.why + ' conf ' + c.conf };
  }
  function action(t, a, n, via, extra) {
    t = t || now(); via = via || 'hand';
    var fam = famOf(a, n), lh = lastHand(t);
    var e = { t: t, kind: 'action', a: a, n: n || 0, via: via, g: extra && extra.g || null, rule: extra && extra.rule || null,
      f: via === 'hand' || via === 'learned' ? tracker.last.f : null };
    if ((via === 'hand' || via === 'learned') && lh && INVERSE[famOf(lh.a, lh.n)] === fam && t - lh.t < 1300 && (fam === 'in' || fam === 'out')) {
      S.bounces = S.bounces.concat([{ t: t, ms: t - lh.t, pair: famOf(lh.a, lh.n) + '>' + fam }]).slice(-10);
      var recent = S.bounces.filter(function (b) { return t - b.t < 120000; });
      if (recent.length >= 3 && S.th.oppMs < 1100) {
        var mx = 0; recent.forEach(function (b) { if (b.ms > mx) mx = b.ms; });
        setTh('oppMs', clamp(Math.round(mx + 150), 600, BOUNDS.oppMs[1]), recent.length + ' return strokes in 2 min (' + recent.map(function (b) { return b.pair + ' ' + b.ms + 'ms'; }).join(', ') + ')');
      }
    }
    ev(e); settle(t);
    return e;
  }
  function speech(t, text) {
    t = t || now();
    var cs = cards(), it = detectIntent(text, { cards: cs }), lh = lastHand(t);
    ev({ t: t, kind: 'speech', text: short(text, 240), it: it, cardsList: cs });
    it.last = lh ? { a: lh.a, n: lh.n, t: lh.t, fam: famOf(lh.a, lh.n) } : null;
    it.echo = !!(it.intent && !it.correction && lh && t - lh.t <= dedupeMs && famOf(lh.a, lh.n) === it.intent);
    it.undo = !!(it.correction && lh && t - lh.t <= AL.correctionMs && !lh.undone);
    if (it.echo) it.why += '; echo of the hand ' + it.intent + ' ' + (t - lh.t) + ' ms ago (not acted twice)';
    settle(t);
    return it;
  }
  function undo(t, of) {
    t = t || now(); var lh = lastHand(t); if (!lh) return null;
    lh.undone = true; return ev({ t: t, kind: 'undo', of: of == null ? lh.t : of });
  }
  function setTh(k, v, why) {
    var old = S.th[k]; v = r2(clamp(v, BOUNDS[k][0], BOUNDS[k][1])); if (v === old) return false;
    S.th[k] = v; S.why[k] = k + ' ' + old + ' -> ' + v + ': ' + why; dirty = true; return true;
  }
  /* threshold adaptation, guarded: the shipped rules (simRule) must score no worse on this person's labels + idle */
  function ruleScore(th) {
    var ok = 0, n = 0;
    S.ex.forEach(function (e) { if (e.src === 'pseudo') return; n++; if (simRule(th, e.f) === e.y) ok++; });
    S.pool.forEach(function (p) { if (p.idle) { n++; if (simRule(th, p.f) === 'none') ok++; } });
    return n ? ok / n : 1;
  }
  function propose(kind, obs, list, apply) {
    var arr = S.obs[kind] = (S.obs[kind] || []).concat([r2(obs)]).slice(-12);
    var th2 = copy(S.th); apply(th2, arr);
    Object.keys(th2).forEach(function (k) { th2[k] = r2(clamp(th2[k], BOUNDS[k][0], BOUNDS[k][1])); });
    var s0 = ruleScore(S.th), s1 = ruleScore(th2);
    var keys = Object.keys(th2).filter(function (k) { return th2[k] !== S.th[k]; });
    if (!keys.length) return;
    if (s1 + 1e-9 < s0) {
      S.hist = S.hist.concat([{ t: now(), kind: 'threshold', accepted: false, why: 'refused ' + keys.join(', ') + ': rule score ' + r2(s0) + ' -> ' + r2(s1) }]).slice(-30);
      S.obs[kind].pop(); return;
    }
    keys.forEach(function (k) { setTh(k, th2[k], list + ' (rule score ' + r2(s0) + ' -> ' + r2(s1) + ')'); });
  }
  function adapt(row) {
    var f = row.f; if (!f) return;
    var y = row.intendedGesture, g = row.rule || row.gesture, P = base;
    // the person's prior counts as TH_PRIOR_W observations, so one noisy label cannot swing a threshold far
    var mean = function (arr, p) { var s = p * TH_PRIOR_W; arr.forEach(function (v) { s += v; }); return s / (arr.length + TH_PRIOR_W); };
    if (row.label === 'missed' && (y === 'twist_r' || y === 'twist_l') && Math.abs(f[0]) * 45 >= 4 && (f[0] > 0) === (y === 'twist_r')) {
      var a = Math.abs(f[0]) * 45;
      propose('twist', a, 'missed twist at ' + r2(a) + '° named by ' + row.via, function (th, arr) {
        th.twistAmp = mean(arr, P.twistAmp); th.twistGain = DEFAULTS.twistGain * Math.sqrt(DEFAULTS.twistAmp / th.twistAmp); });
    } else if (row.correct === false && row.row === 'hand' && (g === 'twist_r' || g === 'twist_l') && y !== g && famOfGesture(y) !== 'right' && famOfGesture(y) !== 'left') {
      var b = Math.abs(f[0]) * 45 * 1.6;
      propose('twist', b, 'unwanted twist at ' + r2(Math.abs(f[0]) * 45) + '°', function (th, arr) {
        th.twistAmp = mean(arr, P.twistAmp); th.twistGain = DEFAULTS.twistGain * Math.sqrt(DEFAULTS.twistAmp / th.twistAmp); });
    } else if (row.label === 'missed' && (y === 'pull' || y === 'push')) {
      var q = Math.exp(Math.abs(f[2]) * LN(1.3));
      if (q > 1.03) propose('pull', Math.max(1.08, 0.92 * q), 'missed ' + y + ' at size ratio ' + r2(q), function (th, arr) { th.pullRatio = mean(arr, P.pullRatio); });
    } else if (row.correct === false && row.row === 'hand' && (g === 'pull' || g === 'push') && y !== g) {
      var q2 = Math.exp(Math.abs(f[2]) * LN(1.3));
      propose('pull', Math.min(1.6, 1.12 * q2), 'unwanted ' + g + ' at size ratio ' + r2(q2), function (th, arr) { th.pullRatio = mean(arr, P.pullRatio); });
    } else if (row.label === 'missed' && (y === 'spread' || y === 'pinch')) {
      var s = Math.exp(Math.abs(f[3]) * LN(1.35));
      if (s > 1.03) propose('spread', Math.max(1.1, 0.92 * s), 'missed ' + y + ' at distance ratio ' + r2(s), function (th, arr) { th.spreadRatio = mean(arr, P.spreadRatio); });
    } else if (row.correct === false && row.row === 'hand' && (g === 'spread' || g === 'pinch') && y !== g) {
      var s2 = Math.exp(Math.abs(f[3]) * LN(1.35));
      propose('spread', Math.min(1.7, 1.12 * s2), 'unwanted ' + g + ' at distance ratio ' + r2(s2), function (th, arr) { th.spreadRatio = mean(arr, P.spreadRatio); });
    } else if (row.label === 'missed' && (y === 'fist' || y === 'num1' || y === 'num2' || y === 'num3' || y === 'thumb_up' || y === 'thumb_down')) {
      var h = f[11] * 1000;
      if (h < S.th.holdMs) propose('hold', Math.max(150, 0.85 * h), 'missed ' + y + ' held ' + Math.round(h) + ' ms', function (th, arr) { th.holdMs = mean(arr, P.holdMs); });
    } else if (row.correct === false && row.row === 'hand' && (g === 'fist' || g === 'num1' || g === 'num2' || g === 'num3' || g === 'thumb_up' || g === 'thumb_down') && y !== g) {
      propose('hold', 1.3 * S.th.holdMs, 'unwanted ' + g + ' after a ' + S.th.holdMs + ' ms hold', function (th, arr) { th.holdMs = mean(arr, P.holdMs); });
    }
  }
  /* settle actions whose correction window has passed: align -> row -> example -> thresholds -> learn */
  function settle(t) {
    var H = Math.max(AL.window, AL.correctionMs) + 50, sorted = null, nNew = 0;
    for (var i = 0; i < ring.length; i++) {
      var e = ring[i];
      if (e.kind !== 'action' || settled[e.t + ':' + e.a] || t - e.t < H) continue;
      settled[e.t + ':' + e.a] = 1;
      if (!sorted) sorted = sortEv(ring);
      var row = alignOne(sorted, sorted.indexOf(e), AL); row.pid = pid;
      S.rows = S.rows.concat([row]).slice(-300);
      if (row.f && row.correct === true && row.gesture && GESTURES[row.gesture]) { addEx(row.gesture, row.f, 1, 'confirm', row); nNew++; }
      else if (row.f && row.correct === false && row.intendedGesture) {
        addEx(row.intendedGesture, row.f, row.intendedGesture === 'none' ? 0.5 : 1, row.label, row); nNew++;
        if (row.rule || row.gesture) { var k = (row.rule || row.gesture) + '>' + row.intendedGesture; S.conf[k] = (S.conf[k] || 0) + 1; }
        adapt(row);
      } else if (row.f && row.row === 'hand') S.pool = S.pool.concat([{ t: row.t, f: row.f, rule: row.gesture }]).slice(-300);
      dirty = true;
    }
    if (S.pendingIdle && S.pendingIdle.length) {
      var keep = [];
      S.pendingIdle.forEach(function (p) {
        if (t - p.t < H) { keep.push(p); return; }
        var busy = ring.some(function (x) { return (x.kind === 'action' || (x.kind === 'speech' && x.it && x.it.intent)) && Math.abs(x.t - p.t) < 1500; });
        if (!busy) S.pool = S.pool.concat([{ t: p.t, f: p.f, rule: 'none', idle: 1 }]).slice(-300);
      });
      S.pendingIdle = keep;
    }
    if (nNew) learn();
    if (dirty && store && t - lastSave > 3000) save(t);
  }
  function addEx(y, f, w, src, row) {
    S.ex.push({ t: row.t, y: y, f: f, w: w, src: src, on: false, why: short(row.why, 160) });
    if (S.ex.length > 400) S.ex.splice(0, S.ex.length - 400);
  }
  /* learn(): accept new labels only if held-out accuracy does not drop; then recursive relabelling with pseudo-labels */
  function learn() {
    var t = now();
    S.pseudo.forEach(function (p) { p.w = r2(p.w * 0.7); });
    S.pseudo = S.pseudo.filter(function (p) { return p.w >= 0.1; });
    var on = S.ex.filter(function (e) { return e.on; }), cand = S.ex.filter(function (e) { return !e.on; });
    var rep = { t: t, kind: 'learn', accepted: null, before: null, after: null, pseudo: 0, rounds: 0, why: '' };
    if (cand.length) {
      // the guard is measured on what this person already taught (held-out slice, or leave-one-out while small), so a
      // batch of new labels cannot vote itself in by contradicting the old ones. New labels are tried one class at a time
      // (deterministic order), so one bad group does not sink the good ones.
      var groups = {}; cand.forEach(function (e) { (groups[e.y] = groups[e.y] || []).push(e); });
      var keys = Object.keys(groups).sort(), acc = on.slice(), took = [], refused = [];
      var e0 = evaluate(acc.concat(S.pseudo), on);
      rep.before = e0.acc == null ? null : r3(e0.acc); rep.mode = e0.mode; rep.n = e0.n;
      var cur = e0;
      keys.forEach(function (y) {
        var g = groups[y], e1 = evaluate(acc.concat(g, S.pseudo), on);
        if (on.length >= 2 && cur.acc != null && e1.acc + 1e-9 < cur.acc) {
          refused.push(g.length + ' ' + y + ' (' + pct(cur.acc) + ' -> ' + pct(e1.acc) + ')');
          g.forEach(function (e) { e.q = (e.q || 0) + 1; });
        } else { g.forEach(function (e) { e.on = true; }); acc = acc.concat(g); took.push(g.length + ' ' + y); cur = e1.acc == null ? cur : e1; }
      });
      S.ex = S.ex.filter(function (e) { return e.on || (e.q || 0) < 3; });   // a label refused 3 times is dropped
      rep.after = cur.acc == null ? null : r3(cur.acc);
      rep.accepted = took.length > 0; rep.refused = refused.length;
      rep.why = (took.length ? 'accepted ' + took.join(', ') : 'accepted nothing') + (refused.length ? '; refused ' + refused.join(', ') : '') +
        (on.length >= 2 ? ' [' + e0.mode + ' accuracy on your earlier labels ' + pct(e0.acc) + ' -> ' + pct(cur.acc) + ']' : ' [too few earlier labels to test against]');
      var all = S.ex.filter(function (e) { return e.on; }), ea = evaluate(all.concat(S.pseudo), all);
      S.acc = ea.acc; S.accN = ea.n; S.accMode = ea.mode; rep.accAll = ea.acc == null ? null : r3(ea.acc);
    }
    // recursive relabelling: re-classify the unlabelled pool with the updated model; keep only confident relabels
    var onNow = S.ex.filter(function (e) { return e.on; }), nLab = onNow.length;
    if (nLab >= 3) {
      var accCur = evaluate(onNow.concat(S.pseudo), onNow).acc;
      for (var round = 1; round <= 3; round++) {
        var m = fit(onNow.concat(S.pseudo)), cap = Math.min(Math.max(2, Math.floor(nLab / 2)), nLab - S.pseudo.length);
        if (cap <= 0) break;
        var have = {}; S.pseudo.forEach(function (p) { have[p.t] = 1; }); onNow.forEach(function (e) { have[e.t] = 1; });
        var picks = [];
        // agree with the independent signal (the rule that fired, or "nothing fired" for idle samples) at conf >= 0.9;
        // overrule it only at conf >= 0.95 for a class with >= 3 real labels that this person has corrected it to >= 2 times
        S.pool.forEach(function (p) {
          if (have[p.t]) return;
          var c = classifyWith(m, p.f), rule = p.rule || 'none', agree = c.top === rule;
          var relabel = !agree && c.conf >= 0.95 && c.margin >= 0.2 && personal(c.top) >= 3 && (S.conf[rule + '>' + c.top] || 0) >= 2;
          if ((agree && c.conf >= 0.9 && c.margin >= 0.15) || relabel) picks.push({ t: p.t, y: c.top, f: p.f, w: 0.5, src: 'pseudo', on: true, conf: c.conf,
            why: 'pseudo round ' + round + ': ' + c.why + ' conf ' + c.conf + (agree ? ' (agrees with ' + rule + ')' : ' (relabels ' + rule + ')') });
        });
        picks.sort(function (a, b) { return b.conf - a.conf || a.t - b.t; }); picks = picks.slice(0, cap);
        if (!picks.length) break;
        var accP = evaluate(onNow.concat(S.pseudo, picks), onNow).acc;
        if (accP + 1e-9 < accCur) { rep.why += '; pseudo round ' + round + ' refused (' + pct(accCur) + ' -> ' + pct(accP) + ')'; break; }
        S.pseudo = S.pseudo.concat(picks); accCur = accP; rep.pseudo += picks.length; rep.rounds = round;
      }
      if (rep.pseudo) rep.why += '; +' + rep.pseudo + ' pseudo-labels in ' + rep.rounds + ' round(s)';
    }
    if (rep.accepted !== null || rep.pseudo) { S.rounds++; S.hist = S.hist.concat([rep]).slice(-30); changed(); }
    return rep;
  }
  function pct(a) { return a == null ? 'n/a' : Math.round(a * 100) + ' %'; }
  function classify(f) { return classifyWith(M(), f || tracker.last.f || GESTURES.none.c); }
  function stats() {
    var per = {}; S.ex.forEach(function (e) { if (e.on) per[e.y] = (per[e.y] || 0) + 1; });
    return { pid: pid, examples: S.ex.filter(function (e) { return e.on; }).length, pending: S.ex.filter(function (e) { return !e.on; }).length,
      pseudo: S.pseudo.length, perClass: per, accuracy: S.acc == null || S.accN < 3 ? null : Math.round(S.acc * 100), accN: S.accN, accMode: S.accMode,
      rounds: S.rounds, rows: S.rows.length, th: thresholds(), why: copy(S.why) };
  }
  var thCache = null, thKey = '';
  function thresholds() { var k = JSON.stringify(S.th); if (k !== thKey) { thKey = k; thCache = derive(S.th); } return thCache; }
  function snapshot(t, force) {
    t = t || now();
    var rows = S.rows.filter(function (r) { return r.t > S.sentT; }).slice(-40);
    var st = stats();
    var out = { v: 1, kind: 'learn', lib: VERSION, pid: pid, t: t, model: { prior: S.prior, th: st.th, why: st.why, examples: st.examples, pseudo: st.pseudo,
      perClass: st.perClass, accuracy: st.accuracy, accN: st.accN, accMode: st.accMode, rounds: st.rounds, last: S.hist.slice(-3) }, rows: rows };
    return { json: JSON.stringify(out), rows: rows, ack: function () { if (rows.length) S.sentT = rows[rows.length - 1].t; dirty = true; } };
  }
  function tick(t) {
    t = t || now(); settle(t);
    if (typeof opts.onSnapshot === 'function' && t - lastSnapT >= snapshotMs) {
      var sn = snapshot(t);
      if (sn.rows.length || !lastSnapT) { lastSnapT = t; var ok = false; try { ok = opts.onSnapshot(sn.json) !== false; } catch (e) {} if (ok) sn.ack(); }
      else lastSnapT = t;
    }
  }
  function save(t) {
    lastSave = t || now(); dirty = false;
    try { if (store) store.setItem(key, JSON.stringify(S)); } catch (e) {}
  }
  function flush(t) { t = (t || now()) + 60000; settle(t); }
  function reset() { S = fresh(); model = null; ring.length = 0; settled = {}; changed(); save(); }
  return { pid: pid, frame: frame, features: features, gesture: gesture, rescue: rescue, action: action, speech: speech, undo: undo,
    learn: learn, classify: classify, thresholds: thresholds, stats: stats, snapshot: snapshot, tick: tick, save: save, flush: flush, reset: reset,
    dataset: function () { return S.rows.slice(); }, examples: function () { return copy(S.ex.concat(S.pseudo)); }, history: function () { return copy(S.hist); },
    events: function () { return ring.slice(); }, onChange: function (fn) { listeners.push(fn); }, state: function () { return S; } };
}

return { VERSION: VERSION, GRAMMAR_VERSION: GRAMMAR_VERSION, FEAT: FEAT, WEIGHT: WEIGHT, GESTURES: GESTURES, CLASSES: CLASSES, DEFAULTS: DEFAULTS, BOUNDS: BOUNDS, PROFILES: PROFILES, profileThresholds: profileThresholds, PRIORS: PRIORS,
  ALIGN: ALIGN, LEX: LEX, plain: plain, detectIntent: detectIntent, matchCards: matchCards, famOf: famOf, INVERSE: INVERSE, ruleGesture: ruleGesture,
  intendedGesture: intendedGesture, classifyLandmarks: classifyLandmarks, fingerState: fingerState, indexDir: indexDir, isPointingAtCamera: isPointingAtCamera, pickSwipe: pickSwipe,
  Tracker: Tracker, featuresOf: featuresOf, fit: fit, classifyWith: classifyWith, evaluate: evaluate,
  simRule: simRule, derive: derive, evidence: evidence, alignOne: alignOne, align: align,
  toNDJSON: toNDJSON, createLearner: createLearner, fnv: fnv };
}

const GestureLearn = factory();
export default GestureLearn;
export const { VERSION, GRAMMAR_VERSION, FEAT, GESTURES, CLASSES, DEFAULTS, BOUNDS, PROFILES, profileThresholds, PRIORS, ALIGN, plain, detectIntent, matchCards, famOf, ruleGesture,
  intendedGesture, classifyLandmarks, fingerState, indexDir, isPointingAtCamera, pickSwipe, Tracker, featuresOf, fit, classifyWith, evaluate, simRule, derive, evidence, alignOne, align,
  toNDJSON, createLearner, fnv } = GestureLearn;

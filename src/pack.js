// A gesture pack is a small JSON file that adds gestures. It is data, never code.
// This file checks a pack: known fields only, values inside safe limits, no links, no names or numbers that point to a
// person, and no raw hand points.

import { contentSha256 } from './content-hash.js';
import { CMD_ENUM } from './commands.js';
import { GESTURES, DEFAULTS, BOUNDS, GRAMMAR_VERSION } from './learner.js';

export const PACK_KIND = 'gesture-pack';
export const PACK_SCHEMA = 1;
export const LICENCES = ['CC0-1.0', 'MIT'];

export const PACK_KEYS = ['kind', 'schema', 'id', 'version', 'grammarCompat', 'grammarMin', 'title',
  'licence', 'createdBucket', 'bindings', 'detectors', 'profile', 'curve', 'sounds', 'examples',
  'contentHash', 'members'];
const BINDING_KEYS = ['gesture', 'cmd', 'n', 'sym', 'centroid', 'what', 'overrides'];
const DETECTOR_KEYS = ['id', 'kind', 'family', 'label', 'thresholds', 'landmarks'];

const CURVE_FORMULAS = ['linear', 'exp', 'log', 'sigmoid', 'step', 'power', 'sawtooth', 'randomwalk',
  'manual', 'control'];

export const LOCKED_NAMES = {
  thumb_up: 'ok',
  vulcan: 'pin',
  num1: 'n1', num2: 'n2', num3: 'n3',
  palm: 'drop/idle',
};
export const LOCKED_SYMS = {
  '👍': 'ok', '🖖': 'pin', '☝️': 'n1', '✌️': 'n2', '🤟': 'n3',
  '✋': 'drop/idle', '🖐️': 'drop/idle',
  '🖕': 'back',
  '🖕🖕': 'home (wall only)',
};

// ── small helpers ────────────────────────────────────────────────────────────────────────────────
function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function isFiniteNum(x) { return typeof x === 'number' && isFinite(x); }
function isInt(x) { return typeof x === 'number' && Math.floor(x) === x && isFinite(x); }

const LABEL_MAX = 40;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const URL_RE = /\b(?:https?:\/\/|www\.|[\w-]+\.(?:com|net|org|io|app|co|me|xyz)\b)/i;
const LONGDIGITS_RE = /\d{7,}/;              // phone / room code / long id run
function labelError(s, path) {
  if (typeof s !== 'string') return { code: 'label.type', path, msg: path + ' must be a string' };
  if (s.length > LABEL_MAX) return { code: 'label.length', path, msg: path + ' exceeds ' + LABEL_MAX + ' chars' };
  if (EMAIL_RE.test(s)) return { code: 'pii.email', path, msg: path + ' looks like an email (PII)' };
  if (URL_RE.test(s)) return { code: 'pii.url', path, msg: path + ' contains a URL' };
  if (LONGDIGITS_RE.test(s)) return { code: 'pii.digits', path, msg: path + ' contains a long digit run (phone/room code)' };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) ||
      c === 0x20 || c === 0x2d || c === 0x5f || c === 0x27 || c === 0x21 || c === 0x3f ||
      c === 0x2c || c === 0xfe0f || c >= 0x2190; // space - _ ' ! ? , variation-selector, symbols/emoji
    if (!ok) return { code: 'label.charset', path, msg: path + ' has a disallowed character (U+' + c.toString(16) + ')' };
  }
  return null;
}

const FORBIDDEN_KEYS = new Set(['worldlandmarks', 'pid', 'uid', 'room', 'roomcode',
  'email', 'name', 'firstname', 'lastname', 'phone', 'url', 'src', 'href', 'link', 'ip', 'deviceid',
  'devicekey', 'account', 'user', 'userid']);
function scanForbidden(node, path, errors) {
  if (Array.isArray(node)) { node.forEach((v, i) => scanForbidden(v, path + '[' + i + ']', errors)); return; }
  if (!isObj(node)) {
    if (typeof node === 'string') {
      if (EMAIL_RE.test(node)) errors.push({ code: 'pii.email', path, msg: path + ' string contains an email' });
      else if (URL_RE.test(node)) errors.push({ code: 'pii.url', path, msg: path + ' string contains a URL' });
    }
    return;
  }
  for (const k of Object.keys(node)) {
    if (FORBIDDEN_KEYS.has(k.toLowerCase())) {
      errors.push({ code: 'pii.key', path: path + '.' + k, msg: 'forbidden key "' + k + '" (PII / raw-capture / network vector)' });
    }
    scanForbidden(node[k], path + '.' + k, errors);
  }
}
function scanLandmarks(node, path, errors) {
  if (Array.isArray(node)) {
    if (node.length >= 3 && node.every((p) => isObj(p) && isFiniteNum(p.x) && isFiniteNum(p.y))) {
      errors.push({ code: 'examples.rawLandmarks', path, msg: path + ' is a raw landmark array (x/y points) — forbidden' });
      return;
    }
    node.forEach((v, i) => scanLandmarks(v, path + '[' + i + ']', errors));
    return;
  }
  if (isObj(node)) for (const k of Object.keys(node)) scanLandmarks(node[k], path + '.' + k, errors);
}

export function canonicalize(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function bodyOf(pack) {
  const body = {};
  for (const k of Object.keys(pack)) if (k !== 'id' && k !== 'contentHash') body[k] = pack[k];
  return body;
}
export async function computeContentHash(pack) {
  return 'sha256:' + await contentSha256(canonicalize(bodyOf(pack)));
}
export function derivePackId(contentHash) {
  const hex = String(contentHash || '').replace(/^sha256:/, '');
  const alphabet = '0123456789abcdefghijklmnopqrstuv'; // base32hex, lowercase (charset-safe)
  let bits = 0, val = 0, out = '';
  for (let i = 0; i + 1 < hex.length && out.length < 12; i += 2) {
    val = (val << 8) | parseInt(hex.substr(i, 2), 16); bits += 8;
    while (bits >= 5 && out.length < 12) { out += alphabet[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return 'pk_' + out;
}
export async function finalizePack(pack) {
  const out = {};
  for (const k of PACK_KEYS) if (k in pack && k !== 'id' && k !== 'contentHash') out[k] = pack[k];
  out.contentHash = await computeContentHash(out);
  out.id = derivePackId(out.contentHash);
  return out;
}

// ── field validators ─────────────────────────────────────────────────────────────────────────────
function checkHeader(p, errors) {
  if (p.kind !== PACK_KIND) errors.push({ code: 'kind', path: 'kind', msg: 'kind MUST be the literal "' + PACK_KIND + '"' });
  if (p.schema !== PACK_SCHEMA) errors.push({ code: 'schema', path: 'schema', msg: 'schema MUST be ' + PACK_SCHEMA });
  if (typeof p.version !== 'string' || !/^\d+\.\d+\.\d+/.test(p.version)) errors.push({ code: 'version', path: 'version', msg: 'version MUST be SemVer' });
  if (p.grammarCompat !== GRAMMAR_VERSION) errors.push({ code: 'grammarCompat', path: 'grammarCompat', msg: 'grammarCompat MUST equal engine GRAMMAR_VERSION "' + GRAMMAR_VERSION + '"' });
  if (typeof p.grammarMin !== 'string' || !p.grammarMin) errors.push({ code: 'grammarMin', path: 'grammarMin', msg: 'grammarMin MUST be present' });
  const te = labelError(p.title, 'title');
  if (p.title == null || p.title === '') errors.push({ code: 'title', path: 'title', msg: 'title MUST be present' });
  else if (te) errors.push(te);
  if (LICENCES.indexOf(p.licence) < 0) errors.push({ code: 'licence', path: 'licence', msg: 'licence MUST be one of ' + LICENCES.join('/') });
  if (typeof p.createdBucket !== 'string' || !/^\d{4}-W\d{2}$/.test(p.createdBucket)) errors.push({ code: 'createdBucket', path: 'createdBucket', msg: 'createdBucket MUST be a coarse ISO week (YYYY-Www)' });
  if (!Array.isArray(p.bindings)) errors.push({ code: 'bindings.type', path: 'bindings', msg: 'bindings MUST be an array' });
  if (!Array.isArray(p.detectors)) errors.push({ code: 'detectors.type', path: 'detectors', msg: 'detectors MUST be an array' });
  if (!(p.profile == null || isObj(p.profile))) errors.push({ code: 'profile.type', path: 'profile', msg: 'profile MUST be an object or null' });
  if (!(p.curve == null || isObj(p.curve))) errors.push({ code: 'curve.type', path: 'curve', msg: 'curve MUST be an object or null' });
  if (!(p.sounds == null || isObj(p.sounds))) errors.push({ code: 'sounds.type', path: 'sounds', msg: 'sounds MUST be an object or null' });
  if (!(p.examples == null || Array.isArray(p.examples))) errors.push({ code: 'examples.type', path: 'examples', msg: 'examples MUST be an array or null' });
}

function checkBinding(b, i, errors) {
  const path = 'bindings[' + i + ']';
  if (!isObj(b)) { errors.push({ code: 'binding.type', path, msg: path + ' MUST be an object' }); return; }
  for (const k of Object.keys(b)) if (BINDING_KEYS.indexOf(k) < 0) errors.push({ code: 'binding.unknownKey', path: path + '.' + k, msg: 'unknown binding key "' + k + '"' });
  const g = b.gesture;
  if (typeof g !== 'string' || !g) errors.push({ code: 'binding.gesture', path: path + '.gesture', msg: 'gesture MUST be a non-empty name' });
  else {
    const ge = labelError(g, path + '.gesture'); if (ge) errors.push(ge);
    if (LOCKED_NAMES[g] != null) errors.push({ code: 'lock.name', path: path + '.gesture', msg: 'gesture "' + g + '" is a HARD LOCK (' + LOCKED_NAMES[g] + ') — a pack MUST NOT rebind it' });
    // collision with an existing non-locked default gesture is allowed only via explicit overrides
    else if (GESTURES[g] && b.overrides !== true) errors.push({ code: 'binding.collision', path: path + '.gesture', msg: 'gesture "' + g + '" collides with a default class; set overrides:true to rebind it' });
  }
  if (b.sym != null && LOCKED_SYMS[b.sym] != null) errors.push({ code: 'lock.sym', path: path + '.sym', msg: 'symbol "' + b.sym + '" is a HARD LOCK (' + LOCKED_SYMS[b.sym] + ') — a pack MUST NOT rebind it' });
  if (b.sym != null) { const se = labelError(b.sym, path + '.sym'); if (se) errors.push(se); }
  if (typeof b.cmd !== 'string' || !CMD_ENUM.has(b.cmd)) errors.push({ code: 'binding.cmd', path: path + '.cmd', msg: 'cmd MUST be one of: ' + Array.from(CMD_ENUM).join(', ') });
  if (b.n != null) {
    if (!isInt(b.n) || b.n < 0 || b.n > 3) errors.push({ code: 'binding.n.range', path: path + '.n', msg: 'n MUST be an integer 0..3 — numbers are 1–3 only, n4/n5 MUST NOT exist' });
    else if (b.n >= 1) errors.push({ code: 'lock.number', path: path + '.n', msg: 'numbers 1–3 are hard-locked to num1/num2/num3; a pack MUST NOT bind a number' });
  }
  if (!Array.isArray(b.centroid) || b.centroid.length !== 13 || !b.centroid.every(isFiniteNum)) errors.push({ code: 'binding.centroid', path: path + '.centroid', msg: 'centroid MUST be exactly 13 finite numbers' });
  if (b.overrides != null && typeof b.overrides !== 'boolean') errors.push({ code: 'binding.overrides', path: path + '.overrides', msg: 'overrides MUST be a boolean' });
  if (b.what != null) { const we = labelError(b.what, path + '.what'); if (we) errors.push(we); }
}

function checkProfile(pr, errors) {
  if (pr == null) return;
  for (const k of Object.keys(pr)) {
    const path = 'profile.' + k, v = pr[k];
    if (k === 'handedness') {
      if (v !== 'swap' && v !== 'default') errors.push({ code: 'profile.handedness', path, msg: 'handedness MUST be "swap" or "default"' });
      continue;
    }
    if (!BOUNDS[k]) { errors.push({ code: 'profile.unknownKey', path, msg: 'profile key "' + k + '" is not a tunable (not in BOUNDS)' }); continue; }
    if (!isFiniteNum(v)) { errors.push({ code: 'profile.type', path, msg: path + ' MUST be a finite number' }); continue; }
    const [lo, hi] = BOUNDS[k];
    if (v < lo || v > hi) errors.push({ code: 'profile.bounds', path, msg: path + ' = ' + v + ' is outside BOUNDS [' + lo + ', ' + hi + ']' });
  }
}

function checkDetector(d, i, errors) {
  const path = 'detectors[' + i + ']';
  if (!isObj(d)) { errors.push({ code: 'detector.type', path, msg: path + ' MUST be an object' }); return; }
  for (const k of Object.keys(d)) if (DETECTOR_KEYS.indexOf(k) < 0) errors.push({ code: 'detector.unknownKey', path: path + '.' + k, msg: 'unknown detector key "' + k + '"' });
  if (typeof d.id !== 'string' || !d.id) errors.push({ code: 'detector.id', path: path + '.id', msg: 'detector id MUST be a non-empty string' });
  if (typeof d.kind !== 'string' || !d.kind) errors.push({ code: 'detector.kind', path: path + '.kind', msg: 'detector kind MUST be a non-empty string' });
  if (d.landmarks !== 21) errors.push({ code: 'detector.landmarks', path: path + '.landmarks', msg: 'detector landmarks MUST be 21 (MediaPipe hand) — never 478 (face)' });
  const fam = String(d.family == null ? '' : d.family).toLowerCase();
  if (/face|emotion|affect|mood|expression/.test(fam)) errors.push({ code: 'detector.family', path: path + '.family', msg: 'detector family MUST NOT be a face/emotion family' });
  if (d.family != null && typeof d.family !== 'string') errors.push({ code: 'detector.familyType', path: path + '.family', msg: 'detector family MUST be a string' });
  if (d.label != null) { const le = labelError(d.label, path + '.label'); if (le) errors.push(le); }
  if (d.thresholds != null) {
    if (!isObj(d.thresholds)) errors.push({ code: 'detector.thresholds', path: path + '.thresholds', msg: 'thresholds MUST be an object of numbers' });
    else for (const k of Object.keys(d.thresholds)) if (!isFiniteNum(d.thresholds[k])) errors.push({ code: 'detector.threshold', path: path + '.thresholds.' + k, msg: 'threshold "' + k + '" MUST be a finite number' });
  }
}

function checkCurve(c, errors) {
  if (c == null) return;
  if (CURVE_FORMULAS.indexOf(c.curve) < 0) errors.push({ code: 'curve.formula', path: 'curve.curve', msg: 'curve.curve MUST be one of: ' + CURVE_FORMULAS.join('|') });
}

function checkSounds(s, errors) {
  if (s == null) return;
  const walk = (node, path) => {
    if (Array.isArray(node)) { node.forEach((v, i) => walk(v, path + '[' + i + ']')); return; }
    if (!isObj(node)) return;
    for (const k of Object.keys(node)) {
      if (k === 'bpm' && isFiniteNum(node[k]) && (node[k] < 54 || node[k] > 140)) errors.push({ code: 'sounds.bpm', path: path + '.bpm', msg: 'bpm MUST be within 54..140' });
      if (k === 'say') { const se = labelError(node[k], path + '.say'); if (se) errors.push(se); }
      walk(node[k], path + '.' + k);
    }
  };
  walk(s, 'sounds');
}

function checkExamples(ex, errors) {
  if (ex == null) return;
  ex.forEach((e, i) => {
    const path = 'examples[' + i + ']';
    if (!isObj(e)) { errors.push({ code: 'example.type', path, msg: path + ' MUST be an object' }); return; }
    const isL3 = e.schema === 'gl-l3/v1';
    const isSynthetic = e.synthetic === true;
    if (!isL3 && !isSynthetic) errors.push({ code: 'example.shape', path, msg: path + ' MUST be an L3 meta-profile (schema "gl-l3/v1") or synthetic (synthetic:true)' });
    for (const k of ['t', 'ts', 'time', 'timestamp', 'at']) if (k in e && isFiniteNum(e[k])) errors.push({ code: 'example.timestamp', path: path + '.' + k, msg: 'fine timestamp "' + k + '" is a re-id signal — forbidden' });
  });
}

export async function parsePack(input, opts) {
  opts = opts || {};
  const errors = [];
  let p = input;
  if (typeof input === 'string') {
    try { p = JSON.parse(input); } catch (e) { return { ok: false, errors: [{ code: 'json', path: '', msg: 'not valid JSON: ' + e.message }], pack: null }; }
  }
  if (!isObj(p)) return { ok: false, errors: [{ code: 'root', path: '', msg: 'a pack MUST be a JSON object' }], pack: null };

  for (const k of Object.keys(p)) if (PACK_KEYS.indexOf(k) < 0) errors.push({ code: 'unknownKey', path: k, msg: 'unknown top-level key "' + k + '"' });

  checkHeader(p, errors);
  if (Array.isArray(p.bindings)) p.bindings.forEach((b, i) => checkBinding(b, i, errors));
  checkProfile(p.profile, errors);
  if (Array.isArray(p.detectors)) p.detectors.forEach((d, i) => checkDetector(d, i, errors));
  checkCurve(p.curve, errors);
  checkSounds(p.sounds, errors);
  checkExamples(p.examples, errors);

  scanForbidden(p, 'pack', errors);
  scanLandmarks(p, 'pack', errors);

  if (opts.verifyHash !== false) {
    if (typeof p.contentHash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(p.contentHash)) {
      errors.push({ code: 'contentHash.format', path: 'contentHash', msg: 'contentHash MUST be "sha256:<64 hex>"' });
    } else {
      const want = await computeContentHash(p);
      if (want !== p.contentHash) errors.push({ code: 'contentHash.mismatch', path: 'contentHash', msg: 'contentHash does not match the canonical body (tampered or stale)' });
      else {
        const id = derivePackId(p.contentHash);
        if (p.id !== id) errors.push({ code: 'id.derive', path: 'id', msg: 'id MUST be derived from contentHash (expected ' + id + ')' });
      }
    }
    if (typeof p.id !== 'string' || !/^pk_[0-9a-v]{12}$/.test(p.id)) errors.push({ code: 'id.format', path: 'id', msg: 'id MUST be "pk_<12-char base32>"' });
  }

  return { ok: errors.length === 0, errors, pack: errors.length === 0 ? p : null };
}

export function toLearnerOptions(pack) {
  const gestures = {};
  (pack.bindings || []).forEach((b) => {
    gestures[b.gesture] = { cmd: b.cmd, n: b.n || 0, sym: b.sym || '', c: b.centroid, what: b.what || '' };
  });
  const th = {};
  if (pack.profile) for (const k of Object.keys(pack.profile)) if (BOUNDS[k]) th[k] = pack.profile[k];
  const prior = { th, why: {} };
  if (pack.profile && pack.profile.handedness) prior.handedness = pack.profile.handedness;
  return { gestures, prior };
}

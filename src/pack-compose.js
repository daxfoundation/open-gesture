// Joins several gesture packs into one, in order. The joined pack is checked again from the start.

import { parsePack, finalizePack } from './pack.js';
import { BOUNDS } from './learner.js';

function mergeBindings(members, errors) {
  const byGesture = new Map(); // gesture name -> accepted binding
  members.forEach((pack, mi) => {
    (pack.bindings || []).forEach((b) => {
      const prev = byGesture.get(b.gesture);
      if (!prev) { byGesture.set(b.gesture, b); return; }
      const sameIntent = prev.cmd === b.cmd && (prev.n || 0) === (b.n || 0);
      if (sameIntent) { byGesture.set(b.gesture, b); return; } // idempotent: keep last
      if (b.overrides === true) { byGesture.set(b.gesture, b); return; } // explicit override wins
      errors.push({ code: 'compose.collision', path: 'members[' + mi + '].bindings',
        msg: 'gesture "' + b.gesture + '" is bound to different intents by two members (' + prev.cmd + ' vs ' + b.cmd + ') with no explicit overrides:true' });
    });
  });
  return Array.from(byGesture.values());
}

function mergeProfiles(members, errors) {
  let profile = null;
  members.forEach((pack) => {
    if (!pack.profile) return;
    profile = profile || {};
    for (const k of Object.keys(pack.profile)) profile[k] = pack.profile[k];
  });
  if (profile) {
    for (const k of Object.keys(profile)) {
      if (k === 'handedness') continue;
      const v = profile[k], b = BOUNDS[k];
      if (b && typeof v === 'number' && (v < b[0] || v > b[1])) {
        errors.push({ code: 'compose.bounds', path: 'profile.' + k, msg: 'merged ' + k + ' = ' + v + ' is outside BOUNDS [' + b[0] + ', ' + b[1] + ']' });
      }
    }
  }
  return profile;
}

function lastNonNull(members, key) {
  let out = null;
  members.forEach((pack) => { if (pack[key] != null) out = pack[key]; });
  return out;
}

export async function composePacks(memberInputs, meta) {
  meta = meta || {};
  const errors = [];
  if (!Array.isArray(memberInputs) || memberInputs.length === 0) {
    return { ok: false, errors: [{ code: 'compose.empty', path: 'members', msg: 'a super pack needs at least one member' }], pack: null, members: [] };
  }

  const members = [];
  for (let i = 0; i < memberInputs.length; i++) {
    const r = await parsePack(memberInputs[i]);
    if (!r.ok) {
      errors.push({ code: 'compose.member', path: 'members[' + i + ']', msg: 'member ' + i + ' is not a valid pack: ' + r.errors.map((e) => e.code).join(', ') });
    } else {
      members.push(r.pack);
    }
  }
  if (errors.length) return { ok: false, errors, pack: null, members: [] };

  const bindings = mergeBindings(members, errors);
  const profile = mergeProfiles(members, errors);
  const detectors = dedupeDetectors(members);
  const examples = members.reduce((acc, p) => acc.concat(p.examples || []), []);
  const provenance = members.map((p) => ({ id: p.id, contentHash: p.contentHash, version: p.version }));

  // 3. Assemble the composed body. grammarMin = the strictest member requires; licence = CC0 only if
  //    every member is CC0, else MIT (both permissive); createdBucket = the latest member's bucket.
  const body = {
    kind: 'gesture-pack', schema: 1,
    version: meta.version || '1.0.0',
    grammarCompat: 'v3',
    grammarMin: members.map((p) => p.grammarMin).sort().slice(-1)[0] || 'v3',
    title: meta.title || 'Super Pack',
    licence: meta.licence || (members.every((p) => p.licence === 'CC0-1.0') ? 'CC0-1.0' : 'MIT'),
    createdBucket: meta.createdBucket || members.map((p) => p.createdBucket).sort().slice(-1)[0] || '2026-W46',
    bindings,
    detectors,
    profile: profile,
    curve: lastNonNull(members, 'curve'),
    sounds: lastNonNull(members, 'sounds'),
    examples: examples.length ? examples : null,
    members: provenance,
  };

  if (errors.length) return { ok: false, errors, pack: null, members: provenance };

  // 4. Finalize (fresh composed hash + id) then re-run the FULL validator over the merged body so no
  //    composition can slip a lock, an out-of-bounds value, or a PII vector past the gate.
  const composed = await finalizePack(body);
  const check = await parsePack(composed);
  if (!check.ok) return { ok: false, errors: check.errors, pack: null, members: provenance };
  return { ok: true, errors: [], pack: composed, members: provenance };
}

function dedupeDetectors(members) {
  const byId = new Map();
  members.forEach((p) => (p.detectors || []).forEach((d) => byId.set(d.id, d)));
  return Array.from(byId.values());
}

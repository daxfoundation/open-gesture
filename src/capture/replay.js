// Plays back recorded hand points, one JSON object per line.

// replay.js — play back recorded raw HandLandmarkerResult NDJSON.
// One JSON object per line. Each line is either:
//   a) a bare HandLandmarkerResult  {landmarks, worldLandmarks?, handedness}, or
//   b) a wrapper  {t?, raw:HandLandmarkerResult, source?}
// Either way we recover {t, raw[, source]} so a recorded session round-trips
// byte-for-byte back into the same Frames (no mirroring, no quantising).

/**
 * Serialise one record to an NDJSON line. The inverse of parseLine.
 * @param {{t?:number, raw:object, source?:object}} rec
 * @returns {string} a single line (no trailing newline)
 */
export function recordToLine(rec) {
  const out = { t: rec.t, raw: rec.raw };
  if (rec.source) out.source = rec.source;
  return JSON.stringify(out);
}

/** Parse one NDJSON line into {t, raw, source?}. Returns null for blank lines. */
export function parseLine(line, fallbackT) {
  const s = line.trim();
  if (!s) return null;
  const obj = JSON.parse(s);
  if (obj && obj.raw && Array.isArray(obj.raw.landmarks)) {
    return { t: obj.t ?? fallbackT, raw: obj.raw, source: obj.source };
  }
  // bare HandLandmarkerResult
  if (obj && Array.isArray(obj.landmarks)) {
    return { t: obj.t ?? fallbackT, raw: obj, source: obj.source };
  }
  throw new Error('replay line is not a HandLandmarkerResult: ' + s.slice(0, 80));
}

/**
 * Parse a whole NDJSON blob into an array of records.
 * Missing per-line `t` is filled from a virtual clock at `fps`.
 * @param {string} text
 * @param {object} [o]
 * @param {number} [o.fps=30]
 * @returns {Array<{t:number, raw:object, source?:object}>}
 */
export function parseNDJSON(text, { fps = 30 } = {}) {
  const dt = 1000 / fps;
  const recs = [];
  const lines = text.split('\n');
  let i = 0;
  for (const line of lines) {
    const rec = parseLine(line, i * dt);
    if (rec) {
      recs.push(rec);
      i++;
    }
  }
  return recs;
}

/**
 * A replay source: a generator of {t, raw, source?} from recorded NDJSON.
 * Pass either `text` (NDJSON string) or `records` (already parsed).
 * @param {object} o
 * @param {string} [o.text]
 * @param {Array} [o.records]
 * @param {number} [o.fps=30]
 * @returns {Generator<{t:number, raw:object, source?:object}>}
 */
export function* replayFrames({ text, records, fps = 30 } = {}) {
  const recs = records || parseNDJSON(text || '', { fps });
  for (const rec of recs) yield rec;
}

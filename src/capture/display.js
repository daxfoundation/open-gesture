// A mirrored copy of a frame, for drawing. The original frame is never changed.

import { smoothHand } from '../smooth.js';

function mirrorLm(p) {
  return { ...p, x: 1 - p.x };
}

/**
 * Return a mirrored (and optionally smoothed) display COPY of a Frame.
 * The original record — including record.raw — is left untouched.
 *
 * @param {object} frame a Frame from frameFromRaw (has .hands, .t)
 * @param {object} [o]
 * @param {boolean} [o.mirror=true] flip x for selfie display
 * @param {boolean} [o.smooth=false] apply One Euro to the display copy
 * @param {object} [o.smoothOpts] {minCutoff, beta, dCutoff} passed to the filter
 * @returns {object} a new Frame-shaped object (no `raw`, no `source`): display only
 */
export function toDisplay(frame, { mirror = true, smooth = false, smoothOpts = {} } = {}) {
  const tSec = frame.t / 1000;
  const hands = frame.hands.map((h) => {
    let lm = h.lm.map((p) => (mirror ? mirrorLm(p) : { ...p }));
    if (smooth) {
      // Key filters by display side so L/R keep independent filter state.
      lm = smoothHand(lm, tSec, smoothOpts, h.user);
    }
    const copy = { user: h.user, side: h.side, lm, score: h.score };
    if (h.world) copy.world = h.world.map((p) => ({ ...p }));
    return copy;
  });
  return { t: frame.t, hands, pose: frame.pose, face: frame.face, sw: frame.sw, display: true };
}

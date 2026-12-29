// Takes the shake out of hand points, and stops a gesture from firing twice.
// The filter is the 1 Euro Filter by Casiez, Roussel and Vogel (CHI 2012, https://doi.org/10.1145/2207676.2208639),
// written here from the paper. It runs once per coordinate for all 21 points of each hand. Your input is never changed.

const TWO_PI = 2 * Math.PI;

/** Compute smoothing factor alpha for a first-order low-pass filter at the given cutoff and dt. */
function computeAlpha(cutoff, dt) {
  const r = TWO_PI * cutoff * dt;
  return r / (r + 1);
}

// ─── OneEuroFilter ────────────────────────────────────────────────────────────

export class OneEuroFilter {
  /**
   * @param {object} [opts]
   * @param {number} [opts.minCutoff=1]  minimum cutoff frequency; lower = smoother static signal
   * @param {number} [opts.beta=0]       speed coefficient; higher = less lag on fast moves
   * @param {number} [opts.dCutoff=1]    cutoff for the derivative low-pass stage
   */
  constructor({ minCutoff = 1.0, beta = 0.0, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this._xPrev = null;
    this._dxPrev = 0;
    this._tPrev = null;
  }

  /**
   * Feed a new sample and return the filtered value.
   * @param {number} x  raw value
   * @param {number} t  timestamp in seconds
   * @returns {number}
   */
  filter(x, t) {
    if (this._tPrev === null) {
      this._xPrev = x;
      this._tPrev = t;
      return x;
    }
    const dt = Math.max(t - this._tPrev, 1e-9);

    // Derivative estimate: low-pass the first difference to reduce noise
    const dxRaw = (x - this._xPrev) / dt;
    const aDx = computeAlpha(this.dCutoff, dt);
    this._dxPrev = this._dxPrev + aDx * (dxRaw - this._dxPrev);

    // Adaptive cutoff: rises with velocity so fast moves pass through with low lag
    const cutoff = this.minCutoff + this.beta * Math.abs(this._dxPrev);
    const aX = computeAlpha(cutoff, dt);
    this._xPrev = this._xPrev + aX * (x - this._xPrev);
    this._tPrev = t;
    return this._xPrev;
  }

  reset() {
    this._xPrev = null;
    this._dxPrev = 0;
    this._tPrev = null;
  }
}

// ─── smoothHand ───────────────────────────────────────────────────────────────

// Module-level store: handId -> Array(21) of [filterX, filterY, filterZ]
const _handFilterStore = new Map();

/**
 * Smooth a 21-landmark hand array through one OneEuroFilter per coordinate.
 * Returns a new array; raw input landmarks are never mutated.
 *
 * @param {Array<{x:number,y:number,z:number}>} landmarks21  21-element landmark array
 * @param {number}        t       timestamp in seconds
 * @param {object}        [opts]  OneEuroFilter params ({minCutoff, beta, dCutoff})
 * @param {string|number} [handId=0]  identifies left vs right hand filter sets
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function smoothHand(landmarks21, t, opts = {}, handId = 0) {
  const key = String(handId);
  if (!_handFilterStore.has(key)) {
    _handFilterStore.set(
      key,
      landmarks21.map(() => [
        new OneEuroFilter(opts),
        new OneEuroFilter(opts),
        new OneEuroFilter(opts),
      ])
    );
  }
  const filters = _handFilterStore.get(key);
  return landmarks21.map((lm, i) => {
    const [fx, fy, fz] = filters[i];
    return Object.assign({}, lm, {
      x: fx.filter(lm.x, t),
      y: fy.filter(lm.y, t),
      z: fz.filter(lm.z, t),
    });
  });
}

/** Remove filter state for a hand id (call when tracking is lost or tests need a clean slate). */
export function resetHandFilters(handId = 0) {
  _handFilterStore.delete(String(handId));
}

// ─── createGuards ─────────────────────────────────────────────────────────────

export function createGuards({
  holdMs = 0,
  rearmMs = 400,
  oppMs = 1300,
  stillSpeed = 0.06,
  stillWindowMs = 150,
  stillHoldMs = 400,
} = {}) {
  // Per-shape last-fire timestamps (ms)
  const lastFire = new Map();
  // Per-command suppression expiry timestamps (ms), set by opposite firing
  const suppressedUntil = new Map();
  // Stillness tracking
  let stillSince = null;

  return {
    /**
     * Returns true if the shape is allowed to fire now (rearm guard / refractory).
     * Blocked until rearmMs have elapsed since last fire.
     * @param {string} shapeId
     * @param {number} nowMs
     * @returns {boolean}
     */
    canFire(shapeId, nowMs) {
      const last = lastFire.get(shapeId);
      if (last === undefined) return true;
      return (nowMs - last) >= rearmMs;
    },

    /**
     * Record that shapeId fired at nowMs.
     * If oppositeId is provided, it is suppressed for oppMs (return-stroke guard).
     * @param {string} shapeId
     * @param {number} nowMs
     * @param {string} [oppositeId]
     */
    recordFire(shapeId, nowMs, oppositeId) {
      lastFire.set(shapeId, nowMs);
      if (oppositeId !== undefined) {
        suppressedUntil.set(String(oppositeId), nowMs + oppMs);
      }
    },

    /**
     * Returns true if commandId is currently suppressed by an opposite firing.
     * @param {string} commandId
     * @param {number} nowMs
     * @returns {boolean}
     */
    isSuppressed(commandId, nowMs) {
      const until = suppressedUntil.get(String(commandId));
      if (until === undefined) return false;
      return nowMs < until;
    },

    /**
     * Feed a hand speed sample.
     * Call on each frame with the current landmark velocity magnitude.
     * @param {number} speed  magnitude in the same units as stillSpeed threshold
     * @param {number} nowMs  current time in ms
     */
    sampleSpeed(speed, nowMs) {
      if (speed > stillSpeed) {
        stillSince = null;
      } else if (stillSince === null) {
        stillSince = nowMs;
      }
    },

    /**
     * Returns true if the hand has been still (speed <= stillSpeed) continuously
     * for >= stillHoldMs.
     * @param {number} nowMs
     * @returns {boolean}
     */
    isStill(nowMs) {
      if (stillSince === null) return false;
      return (nowMs - stillSince) >= stillHoldMs;
    },

    // Expose config for callers that want to inspect or display thresholds
    holdMs,
    rearmMs,
    oppMs,
    stillSpeed,
    stillWindowMs,
    stillHoldMs,
  };
}

/*
 * sdk/src/strategy.js: liquidity shapes for LBRouter.addLiquidity. Pure ES module, no dependencies.
 *
 * buildDistribution() returns the router's deltaIds / distributionX / distributionY for one of three shapes:
 *   spot    uniform: the same value in every bin of the range
 *   curve   a bell centred on the active bin: most value near the price, 10% of the peak at the range edges
 *   bidask  the bell mirrored: most value at the range edges, 10% of the peak at the active bin
 *
 * LB's rules, which the output always follows (BinHelper.verifyAmounts would revert otherwise):
 *   - token X only goes to bins at or above the active bin, token Y only to bins at or below it;
 *   - the active bin takes both, each side giving it half the weight a full bin would get, so its total value
 *     matches its neighbours when the two sides are worth the same;
 *   - each distribution entry is a share of that side's amount in 1e18 units; every side that has at least one
 *     eligible bin sums to exactly 1e18 (rounding dust goes to its heaviest bin), a side with none is all zeros.
 * The pair applies deltaIds to the active id at execution time, so the shape follows the price if it moves before
 * the transaction lands (within idSlippage).
 *
 * Pass amountX and amountY (raw units) whenever they are known: LB reverts the whole deposit (LBPair__ZeroShares)
 * if any listed bin would receive nothing, which happens for a one-sided deposit over a two-sided range or for a
 * small amount spread thin. With amounts, buildDistribution leaves out the bins that would get zero of both tokens
 * (lightest first, one at a time) and spreads that side's 1e18 over the bins that remain, so ids can skip bins.
 */

import { MAX_ID, PRECISION } from './math.js';

export const STRATEGIES = Object.freeze(['spot', 'curve', 'bidask']);
// A soft cap per transaction; pass maxBins to go higher. Measured on a fork with the real contracts: about 80k gas
// per bin that is empty before the deposit and 35k per bin that already holds liquidity (201 new bins ~ 16M gas of
// execution; a rollup charges for the calldata on top).
export const DEFAULT_MAX_BINS = 301;
const DEFAULT_EDGE = 0.1; // curve and bidask: weight at the light end relative to the peak
const WEIGHT_SCALE = 1e12; // weights are rounded to integers at this scale before the exact 1e18 split

function int(name, v) {
  if (!Number.isInteger(v)) throw new TypeError(`${name} must be an integer, got ${v}`);
  return v;
}

/** The inclusive id range from { minId, maxId } or { binsLeft, binsRight } around activeId. */
export function resolveRange({ activeId, binsLeft, binsRight, minId, maxId }) {
  int('activeId', activeId);
  if (minId === undefined && maxId === undefined) {
    minId = activeId - int('binsLeft', binsLeft ?? 0);
    maxId = activeId + int('binsRight', binsRight ?? 0);
  } else {
    int('minId', minId);
    int('maxId', maxId);
  }
  if (minId > maxId) throw new RangeError(`minId ${minId} is above maxId ${maxId}`);
  if (minId < 0 || maxId > MAX_ID) throw new RangeError(`range ${minId}..${maxId} leaves the bin id space 0..${MAX_ID}`);
  return { minId, maxId };
}

/** Gaussian with weight 1 at distance 0 and `edge` at distance `width`. */
function bell(d, width, edge) {
  if (width <= 0) return 1;
  const k = Math.log(1 / edge) / (width * width);
  return Math.exp(-k * d * d);
}

/**
 * Weight of a bin at distance d (>= 0) from the active bin, on a side whose farthest bin is `width` away.
 * Exported so a page can draw the same shape it will deposit.
 */
export function shapeWeight(strategy, d, width, edge = DEFAULT_EDGE) {
  switch (strategy) {
    case 'spot':
      return 1;
    case 'curve':
      return bell(d, width, edge);
    case 'bidask':
      return bell(width - d, width, edge);
    default:
      throw new RangeError(`unknown strategy "${strategy}" (use ${STRATEGIES.join(', ')})`);
  }
}

/** Splits exactly PRECISION across integer weights (largest weight takes the rounding dust). */
function split(weights) {
  const ints = weights.map((w) => (w > 0 ? BigInt(Math.max(1, Math.round(w * WEIGHT_SCALE))) : 0n));
  const total = ints.reduce((a, b) => a + b, 0n);
  if (total === 0n) return ints;
  const out = ints.map((w) => (w * PRECISION) / total);
  const dust = PRECISION - out.reduce((a, b) => a + b, 0n);
  let heaviest = 0;
  for (let i = 1; i < ints.length; i++) if (ints[i] > ints[heaviest]) heaviest = i;
  out[heaviest] += dust;
  return out;
}

/**
 * Builds the router's distribution for a strategy.
 * @param {object} o
 * @param {'spot'|'curve'|'bidask'} o.strategy
 * @param {number} o.activeId     the pair's active bin (read it just before building)
 * @param {number} [o.binsLeft]   bins below the active bin (or give minId/maxId)
 * @param {number} [o.binsRight]  bins above the active bin
 * @param {number} [o.minId]      inclusive range, instead of binsLeft/binsRight
 * @param {number} [o.maxId]
 * @param {number} [o.edge]       curve/bidask: light-end weight relative to the peak, 0 < edge < 1 (default 0.1)
 * @param {number} [o.maxBins]    refuse ranges wider than this (default 301)
 * @param {bigint|number|string} [o.amountX]  raw amount of token X to deposit (see the note above)
 * @param {bigint|number|string} [o.amountY]  raw amount of token Y to deposit
 * @returns {{ strategy: string, activeId: number, minId: number, maxId: number, ids: number[],
 *   deltaIds: number[], distributionX: bigint[], distributionY: bigint[] }}
 */
export function buildDistribution(o) {
  const strategy = o.strategy;
  if (!STRATEGIES.includes(strategy)) throw new RangeError(`unknown strategy "${strategy}" (use ${STRATEGIES.join(', ')})`);
  const activeId = int('activeId', o.activeId);
  const { minId, maxId } = resolveRange(o);
  const maxBins = o.maxBins ?? DEFAULT_MAX_BINS;
  if (maxId - minId + 1 > maxBins) throw new RangeError(`${maxId - minId + 1} bins is more than maxBins ${maxBins}`);
  const edge = o.edge ?? DEFAULT_EDGE;
  if (!(edge > 0 && edge < 1)) throw new RangeError(`edge must be between 0 and 1, got ${edge}`);

  const widthY = minId < activeId ? activeId - minId : 0; // farthest Y bin
  const widthX = maxId > activeId ? maxId - activeId : 0; // farthest X bin
  const ids = [];
  const wx = [];
  const wy = [];
  for (let id = minId; id <= maxId; id++) {
    ids.push(id);
    if (id < activeId) {
      wx.push(0);
      wy.push(shapeWeight(strategy, activeId - id, widthY, edge));
    } else if (id > activeId) {
      wx.push(shapeWeight(strategy, id - activeId, widthX, edge));
      wy.push(0);
    } else {
      wx.push(shapeWeight(strategy, 0, widthX, edge) / 2);
      wy.push(shapeWeight(strategy, 0, widthY, edge) / 2);
    }
  }
  let keep = ids.map(() => true);
  if (o.amountX !== undefined || o.amountY !== undefined) {
    const ax = BigInt(o.amountX ?? 0);
    const ay = BigInt(o.amountY ?? 0);
    if (ax < 0n || ay < 0n) throw new RangeError('amounts must not be negative');
    if (ax === 0n && ay === 0n) throw new RangeError('amountX and amountY are both zero');
    if (ax === 0n) wx.fill(0);
    if (ay === 0n) wy.fill(0);
    keep = ids.map((_, i) => wx[i] > 0 || wy[i] > 0);
    for (;;) {
      const sx = split(wx.map((w, i) => (keep[i] ? w : 0)));
      const sy = split(wy.map((w, i) => (keep[i] ? w : 0)));
      // drop the lightest bin that would get nothing, then split again (its share moves to the others)
      let drop = -1;
      for (let i = 0; i < ids.length; i++) {
        if (!keep[i] || (ax * sx[i]) / PRECISION > 0n || (ay * sy[i]) / PRECISION > 0n) continue;
        const w = sx[i] > sy[i] ? sx[i] : sy[i];
        if (drop < 0 || w < (sx[drop] > sy[drop] ? sx[drop] : sy[drop])) drop = i;
      }
      if (drop < 0) break;
      keep[drop] = false;
      if (!keep.some(Boolean)) throw new RangeError('the amounts are too small to put anything in any bin of this range');
    }
  }
  const pick = (arr) => arr.filter((_, i) => keep[i]);
  const keptIds = pick(ids);
  return {
    strategy,
    activeId,
    minId,
    maxId,
    ids: keptIds,
    deltaIds: keptIds.map((id) => id - activeId),
    distributionX: split(pick(wx)),
    distributionY: split(pick(wy)),
  };
}

/**
 * Per-bin amounts the pair will take, as LiquidityConfigurations.getAmountsAndId computes them
 * (amount * share / 1e18, rounded down). Whatever the rounding leaves is refunded by the pair.
 * Valid for the active id the distribution was built for; the active bin also pays a composition fee when the
 * deposit's X:Y ratio differs from the bin's.
 */
export function previewAmounts(dist, amountX, amountY) {
  const ax = BigInt(amountX);
  const ay = BigInt(amountY);
  const bins = dist.ids.map((id, i) => ({
    id,
    amountX: (ax * dist.distributionX[i]) / PRECISION,
    amountY: (ay * dist.distributionY[i]) / PRECISION,
  }));
  const usedX = bins.reduce((a, b) => a + b.amountX, 0n);
  const usedY = bins.reduce((a, b) => a + b.amountY, 0n);
  return { bins, usedX, usedY, refundX: ax - usedX, refundY: ay - usedY };
}

/** Checks a distribution against LB's rules; returns a list of problems (empty when valid). */
export function validateDistribution({ activeId, deltaIds, distributionX, distributionY }) {
  const problems = [];
  if (deltaIds.length !== distributionX.length || deltaIds.length !== distributionY.length) problems.push('length mismatch');
  let sx = 0n;
  let sy = 0n;
  deltaIds.forEach((d, i) => {
    const x = BigInt(distributionX[i]);
    const y = BigInt(distributionY[i]);
    if (x < 0n || x > PRECISION || y < 0n || y > PRECISION) problems.push(`share out of range at delta ${d}`);
    if (d < 0 && x !== 0n) problems.push(`token X below the active bin at delta ${d}`);
    if (d > 0 && y !== 0n) problems.push(`token Y above the active bin at delta ${d}`);
    const id = activeId + d;
    if (id < 0 || id > MAX_ID) problems.push(`id ${id} out of range`);
    sx += x;
    sy += y;
  });
  if (sx > PRECISION) problems.push('distributionX sums above 1e18');
  if (sy > PRECISION) problems.push('distributionY sums above 1e18');
  return problems;
}

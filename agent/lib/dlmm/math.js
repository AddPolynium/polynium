/*
 * js/dlmm/math.js: bin and price math for Polynium's Liquidity Book v2.2 pairs. Pure ES module, no dependencies,
 * runs in browsers and Node.
 *
 * A pair holds token X and token Y (Y is the quote asset). Bin `id` has the raw price
 *     (1 + binStep / 10_000) ^ (id - 2^23)      raw token Y per raw token X
 * and a human price of raw * 10^(decimalsX - decimalsY) (Y per X in whole tokens).
 *
 * getPriceFromId128 / getIdFromPrice128 port LB's PriceHelper and Uint128x128Math bit for bit (BigInt, 128.128
 * fixed point), so an id or price computed here is the one the contracts compute. The Number helpers are for display.
 * Fees use LB's units: 1e18 = 100%.
 */

export const ID_ONE = 8388608; // 2^23: the bin whose raw price is exactly 1
export const MAX_ID = 16777215; // 2^24 - 1: ids are uint24
export const SCALE_OFFSET = 128n;
export const SCALE = 1n << 128n; // 1.0 in 128.128
export const BASIS_POINT_MAX = 10000;
export const PRECISION = 10n ** 18n; // distributions and fees: 1e18 = 100%
export const MAX_FEE = 10n ** 17n; // LB refuses a swap whose total fee exceeds 10%

const MAX_UINT256 = (1n << 256n) - 1n;
const LOG_SCALE_OFFSET = 127n;
const LOG_SCALE = 1n << LOG_SCALE_OFFSET;
const LOG_SCALE_SQUARED = LOG_SCALE * LOG_SCALE;
const REAL_ID_SHIFT = 1n << 23n;

function checkBinStep(binStep) {
  if (!Number.isInteger(binStep) || binStep < 1 || binStep > 65535) {
    throw new RangeError(`binStep must be an integer from 1 to 65535, got ${binStep}`);
  }
}

function checkId(id) {
  if (!Number.isInteger(id) || id < 0 || id > MAX_ID) throw new RangeError(`bin id must be an integer from 0 to ${MAX_ID}, got ${id}`);
}

/** PriceHelper.getBase: 1 + binStep / 10_000 in 128.128. */
export function getBase(binStep) {
  checkBinStep(binStep);
  return SCALE + (BigInt(binStep) << SCALE_OFFSET) / 10000n;
}

/** BitMath.mostSignificantBit for x > 0. */
function msb(x) {
  return BigInt(x.toString(2).length - 1);
}

/** Uint128x128Math.log2: log2 of a 128.128 number, as a signed 128.128 number (BigInt). */
export function log2x128(x) {
  x = BigInt(x);
  if (x === 1n) return -128n;
  if (x <= 0n) throw new RangeError('log2 of zero');
  x >>= 1n;
  let sign = 1n;
  if (x < LOG_SCALE) {
    sign = -1n;
    x = LOG_SCALE_SQUARED / x;
  }
  const n = msb(x >> LOG_SCALE_OFFSET);
  let result = n << LOG_SCALE_OFFSET;
  let y = x >> n;
  if (y !== LOG_SCALE) {
    for (let delta = 1n << (LOG_SCALE_OFFSET - 1n); delta > 0n; delta >>= 1n) {
      y = (y * y) >> LOG_SCALE_OFFSET;
      if (y >= 1n << (LOG_SCALE_OFFSET + 1n)) {
        result += delta;
        y >>= 1n;
      }
    }
  }
  return (result * sign) << 1n;
}

/** Uint128x128Math.pow: x (128.128) to the integer power y, as 128.128 (BigInt). */
export function powx128(x, y) {
  x = BigInt(x);
  y = BigInt(y);
  if (y === 0n) return SCALE;
  let invert = false;
  let absY = y;
  if (absY < 0n) {
    absY = -absY;
    invert = !invert;
  }
  let result = 0n;
  if (absY < 0x100000n) {
    result = SCALE;
    let squared = x;
    if (x > (1n << 128n) - 1n) {
      squared = MAX_UINT256 / squared;
      invert = !invert;
    }
    for (let bit = 0n; bit < 20n; bit++) {
      if (absY & (1n << bit)) result = ((result * squared) & MAX_UINT256) >> 128n;
      squared = ((squared * squared) & MAX_UINT256) >> 128n;
    }
  }
  if (result === 0n) throw new RangeError(`pow underflow: ${x} ^ ${y}`);
  return invert ? MAX_UINT256 / result : result;
}

/** PriceHelper.getPriceFromId: the 128.128 raw price of bin `id` (what LBPair.getPriceFromId returns). */
export function getPriceFromId128(id, binStep) {
  checkId(id);
  return powx128(getBase(binStep), BigInt(id) - REAL_ID_SHIFT);
}

/**
 * PriceHelper.getIdFromPrice: the bin id of a 128.128 raw price (what LBPair.getIdFromPrice returns).
 * Rounding is LB's: id = 2^23 + trunc(log2(price) / log2(base)), truncation toward zero, so a price between two
 * bins maps to the bin nearer to id 2^23 (down for prices above 1, up for prices below 1).
 */
export function getIdFromPrice128(price128, binStep) {
  const realId = log2x128(BigInt(price128)) / log2x128(getBase(binStep)); // BigInt division truncates toward zero
  const id = REAL_ID_SHIFT + realId;
  if (id < 0n || id > BigInt(MAX_ID)) throw new RangeError(`price ${price128} is outside the bin id range`);
  return Number(id);
}

/** Parses a decimal number or string (e.g. 412.5, "0.00031", "3e-11") into an exact fraction { num, den }. */
export function toFraction(value) {
  if (typeof value === 'bigint') return { num: value, den: 1n };
  const s = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value).trim();
  const m = /^(-)?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!s || !m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) throw new TypeError(`not a decimal number: ${value}`);
  const frac = m[3] || '';
  let num = BigInt((m[2] || '0') + frac);
  let den = 10n ** BigInt(frac.length);
  const exp = m[4] ? Number(m[4]) : 0;
  if (exp > 0) num *= 10n ** BigInt(exp);
  else if (exp < 0) den *= 10n ** BigInt(-exp);
  if (m[1]) num = -num;
  return { num, den };
}

/** Human price (Y per X in whole tokens; number or decimal string) to LB's 128.128 raw price, rounded down. */
export function priceToPrice128(price, decimalsX, decimalsY) {
  let { num, den } = toFraction(price);
  if (num <= 0n) throw new RangeError(`price must be positive, got ${price}`);
  const shift = decimalsY - decimalsX; // raw = human * 10^(decimalsY - decimalsX)
  if (shift > 0) num *= 10n ** BigInt(shift);
  else if (shift < 0) den *= 10n ** BigInt(-shift);
  return (num << SCALE_OFFSET) / den;
}

/** LB's 128.128 raw price to a human price (Number, Y per X in whole tokens). */
export function price128ToPrice(price128, decimalsX, decimalsY) {
  return (Number(BigInt(price128)) / 2 ** 128) * 10 ** (decimalsX - decimalsY);
}

/** Human price of bin `id` (Number, Y per X), computed from LB's exact 128.128 price. */
export function priceFromId(id, binStep, decimalsX, decimalsY) {
  return price128ToPrice(getPriceFromId128(id, binStep), decimalsX, decimalsY);
}

/** Bin id of a human price (Y per X; number or decimal string), with LB's rounding (see getIdFromPrice128). */
export function idFromPrice(price, binStep, decimalsX, decimalsY) {
  return getIdFromPrice128(priceToPrice128(price, decimalsX, decimalsY), binStep);
}

/** Inclusive bin id range covering a human price range. */
export function priceRangeToIds(minPrice, maxPrice, binStep, decimalsX, decimalsY) {
  const a = idFromPrice(minPrice, binStep, decimalsX, decimalsY);
  const b = idFromPrice(maxPrice, binStep, decimalsX, decimalsY);
  return { minId: Math.min(a, b), maxId: Math.max(a, b) };
}

/** A raw price with 18 decimals (1e18 = 1.0) to 128.128, LB's convertDecimalPriceTo128x128 (price * 2^128 / 1e18). */
export function decimalPriceToPrice128(price1e18) {
  return (BigInt(price1e18) << SCALE_OFFSET) / PRECISION;
}

/** PairParameterHelper.getBaseFee: baseFactor * binStep * 1e10 (BigInt, 1e18 = 100%). */
export function getBaseFee(baseFactor, binStep) {
  return BigInt(baseFactor) * BigInt(binStep) * 10n ** 10n;
}

/** PairParameterHelper.getVariableFee: ((volAcc * binStep)^2 * variableFeeControl + 99) / 100 (BigInt, 1e18 = 100%). */
export function getVariableFee(volatilityAccumulator, binStep, variableFeeControl) {
  const vfc = BigInt(variableFeeControl);
  if (vfc === 0n) return 0n;
  const prod = BigInt(volatilityAccumulator) * BigInt(binStep);
  return (prod * prod * vfc + 99n) / 100n;
}

/** Base fee plus variable fee (BigInt, 1e18 = 100%). */
export function getTotalFee({ baseFactor, variableFeeControl }, binStep, volatilityAccumulator = 0) {
  return getBaseFee(baseFactor, binStep) + getVariableFee(volatilityAccumulator, binStep, variableFeeControl);
}

/** A 1e18-based fee (BigInt or number) as a percentage Number, e.g. 2500000000000000n -> 0.25. */
export function feeToPercent(fee) {
  return Number(BigInt(fee)) / 1e16;
}

/** Splits LB's packed bytes32 amounts (low 128 bits = X, high 128 bits = Y), e.g. Swap event fields. */
export function unpackAmounts(packed) {
  const v = typeof packed === 'bigint' ? packed : BigInt(packed);
  return { x: v & ((1n << 128n) - 1n), y: v >> 128n };
}

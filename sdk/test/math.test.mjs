// node --test sdk/test/   (or: npm test, inside sdk/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ID_ONE, SCALE, getBase, getPriceFromId128, getIdFromPrice128, priceToPrice128, price128ToPrice, priceFromId,
  idFromPrice, priceRangeToIds, toFraction, getBaseFee, getVariableFee, getTotalFee, feeToPercent, unpackAmounts,
  decimalPriceToPrice128, log2x128, powx128,
} from '../src/math.js';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/lb-price.json', import.meta.url), 'utf8'));

test('fixtures cover every Polynium bin step', () => {
  const steps = new Set(fixtures.map((f) => f.binStep));
  assert.deepEqual([...steps].sort((a, b) => a - b), [1, 2, 5, 10, 15, 20, 25, 50, 80, 100, 125, 200]);
  assert.ok(fixtures.length >= 300);
});

test('getPriceFromId128 equals LB PriceHelper.getPriceFromId bit for bit', () => {
  for (const f of fixtures) {
    assert.equal(getPriceFromId128(f.id, f.binStep), BigInt(f.price), `id ${f.id} binStep ${f.binStep}`);
  }
});

test('getIdFromPrice128 equals LB PriceHelper.getIdFromPrice (exact, one below, one above, between bins)', () => {
  for (const f of fixtures) {
    const p = BigInt(f.price);
    assert.equal(getIdFromPrice128(p, f.binStep), f.idOfPrice, `price of ${f.id}`);
    assert.equal(getIdFromPrice128(p - 1n, f.binStep), f.idOfPriceMinus1, `price-1 of ${f.id}`);
    assert.equal(getIdFromPrice128(p + 1n, f.binStep), f.idOfPricePlus1, `price+1 of ${f.id}`);
    assert.equal(getIdFromPrice128(BigInt(f.mid), f.binStep), f.idOfMid, `mid above ${f.id}`);
  }
});

test('id 2^23 is price 1, base and edge cases', () => {
  assert.equal(getPriceFromId128(ID_ONE, 25), SCALE);
  assert.equal(getIdFromPrice128(SCALE, 25), ID_ONE);
  assert.equal(getBase(10000), 2n * SCALE);
  assert.equal(log2x128(SCALE), 0n);
  assert.equal(log2x128(2n * SCALE), SCALE);
  // LB's pow inverts through 2^256 / x, so it is close, not exact: within 2^-120 relative here
  assert.ok((powx128(getBase(10000), 3) - 8n * SCALE) >> 8n === 0n);
  assert.throws(() => getPriceFromId128(-1, 25), RangeError);
  assert.throws(() => getPriceFromId128(1 << 24, 25), RangeError);
  assert.throws(() => getBase(0), RangeError);
  assert.throws(() => getIdFromPrice128(0n, 25), RangeError);
  assert.throws(() => getPriceFromId128(0, 200), RangeError, 'pow underflow far below id 2^23');
});

test('human prices with token decimals', () => {
  // an 8-dp token priced in a 6-dp stable: 345 per token -> raw 3.45 stable units per token unit
  const id = idFromPrice(345, 25, 8, 6);
  const p = priceFromId(id, 25, 8, 6);
  assert.ok(p <= 345 && p > 345 / 1.0025, `bin price ${p} brackets 345 from below (LB truncates toward id 2^23)`);
  assert.ok(priceFromId(id + 1, 25, 8, 6) > 345);
  // an 18-dp token (WETH, a stock token) priced in a 6-dp stable (USDG): raw price far below 1, so truncation rounds the id up
  const idH = idFromPrice('60.05', 20, 18, 6);
  const pH = priceFromId(idH, 20, 18, 6);
  assert.ok(pH >= 60.05 && pH < 60.05 * 1.002, `bin price ${pH} brackets 60.05 from above`);
  assert.equal(idFromPrice('60.05', 20, 18, 6), getIdFromPrice128(priceToPrice128(60.05, 18, 6), 20));
  // conversions both ways
  assert.equal(price128ToPrice(priceToPrice128('1234.5', 6, 6), 6, 6), 1234.5);
  assert.equal(priceToPrice128(1, 18, 18), SCALE);
  assert.equal(priceToPrice128(1, 8, 6), SCALE / 100n);
  const r = priceRangeToIds(400, 300, 25, 8, 6);
  assert.ok(r.minId < r.maxId);
  assert.equal(r.minId, idFromPrice(300, 25, 8, 6));
  assert.equal(decimalPriceToPrice128(10n ** 18n), SCALE);
});

test('toFraction parses decimals exactly', () => {
  assert.deepEqual(toFraction('0.00031'), { num: 31n, den: 100000n });
  assert.deepEqual(toFraction(3e-11), { num: 3n, den: 10n ** 11n });
  assert.deepEqual(toFraction('1.5e3'), { num: 15000n, den: 10n });
  assert.deepEqual(toFraction(12n), { num: 12n, den: 1n });
  assert.throws(() => toFraction('abc'), TypeError);
  assert.throws(() => toFraction(NaN), TypeError);
  assert.throws(() => priceToPrice128(0, 18, 6), RangeError);
});

test('fees match PairParameterHelper', () => {
  assert.equal(getBaseFee(10000, 25), 2_500_000_000_000_000n); // 0.25%
  assert.equal(feeToPercent(getBaseFee(10000, 25)), 0.25);
  // bin step 25 preset at its max volatility accumulator (350,000): LB's own lens figure 1.3984375%
  assert.equal(getBaseFee(10000, 25) + getVariableFee(350000, 25, 15000), 13_984_375_000_000_000n);
  assert.equal(getTotalFee({ baseFactor: 12500, variableFeeControl: 5000 }, 200, 100000), 45_000_000_000_000_000n);
  assert.equal(getVariableFee(123, 25, 0), 0n);
});

test('unpackAmounts splits LB packed bytes32 (X low, Y high)', () => {
  const packed = '0x' + (5n).toString(16).padStart(32, '0') + (7n).toString(16).padStart(32, '0');
  assert.deepEqual(unpackAmounts(packed), { x: 7n, y: 5n });
});

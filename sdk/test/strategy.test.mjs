// node --test sdk/test/   (or: npm test, inside sdk/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDistribution, previewAmounts, validateDistribution, resolveRange, shapeWeight, STRATEGIES } from '../src/strategy.js';

const E18 = 10n ** 18n;
const sum = (a) => a.reduce((x, y) => x + BigInt(y), 0n);

test('every strategy: sides sum to exactly 1e18 and follow LB placement rules', () => {
  for (const strategy of STRATEGIES) {
    for (const [left, right] of [[10, 10], [0, 5], [5, 0], [3, 17], [1, 1], [0, 0], [50, 50]]) {
      const d = buildDistribution({ strategy, activeId: 8388608, binsLeft: left, binsRight: right });
      assert.equal(d.ids.length, left + right + 1);
      assert.deepEqual(validateDistribution(d), [], `${strategy} ${left}/${right}`);
      assert.equal(sum(d.distributionX), E18, `${strategy} X sum`);
      assert.equal(sum(d.distributionY), E18, `${strategy} Y sum`);
      d.deltaIds.forEach((delta, i) => {
        if (delta < 0) assert.equal(d.distributionX[i], 0n);
        if (delta > 0) assert.equal(d.distributionY[i], 0n);
      });
    }
  }
});

test('ranges entirely on one side of the active bin use one token only', () => {
  const above = buildDistribution({ strategy: 'spot', activeId: 100, minId: 105, maxId: 110 });
  assert.equal(sum(above.distributionX), E18);
  assert.equal(sum(above.distributionY), 0n);
  const below = buildDistribution({ strategy: 'curve', activeId: 100, minId: 80, maxId: 99 });
  assert.equal(sum(below.distributionY), E18);
  assert.equal(sum(below.distributionX), 0n);
  assert.deepEqual(validateDistribution(below), []);
});

test('spot is uniform, the active bin takes half from each side', () => {
  const d = buildDistribution({ strategy: 'spot', activeId: 1000, binsLeft: 4, binsRight: 4 });
  const xs = d.distributionX.slice(5); // bins above the active one
  for (const x of xs) assert.ok(x === xs[0] || x === xs[0] + 1n || x === xs[0] - 1n);
  const active = d.deltaIds.indexOf(0);
  // 4 full bins + 1 half bin per side: full = 1e18 / 4.5
  assert.ok(Math.abs(Number(d.distributionX[active]) * 2 - Number(xs[0])) < 1e3);
  assert.ok(Math.abs(Number(xs[0]) - 1e18 / 4.5) < 1e3);
});

test('curve peaks at the active bin, bidask at the edges (mirror images)', () => {
  const c = buildDistribution({ strategy: 'curve', activeId: 0 + 500, binsLeft: 10, binsRight: 10 });
  const b = buildDistribution({ strategy: 'bidask', activeId: 500, binsLeft: 10, binsRight: 10 });
  const cx = c.distributionX.slice(11).map(Number);
  const bx = b.distributionX.slice(11).map(Number);
  for (let i = 1; i < cx.length; i++) {
    assert.ok(cx[i] < cx[i - 1], 'curve falls away from the price');
    assert.ok(bx[i] > bx[i - 1], 'bidask rises toward the edges');
  }
  assert.ok(Math.abs(cx[cx.length - 1] / cx[0] - shapeWeight('curve', 10, 10) / shapeWeight('curve', 1, 10)) < 1e-6);
  assert.ok(Math.abs(shapeWeight('curve', 10, 10) - 0.1) < 1e-12, 'edge weight 10% of the peak');
  assert.ok(Math.abs(shapeWeight('bidask', 0, 10) - 0.1) < 1e-12);
  // Y side mirrors X side for a symmetric range
  assert.deepEqual(c.distributionY.slice(0, 10).reverse(), c.distributionX.slice(11));
});

test('with amounts: one-sided deposits leave out the other side and empty bins', () => {
  const xOnly = buildDistribution({ strategy: 'spot', activeId: 100, binsLeft: 5, binsRight: 5, amountX: 10n ** 9n, amountY: 0 });
  assert.deepEqual(xOnly.ids, [100, 101, 102, 103, 104, 105]);
  assert.equal(sum(xOnly.distributionX), E18);
  assert.equal(sum(xOnly.distributionY), 0n);
  const yOnly = buildDistribution({ strategy: 'curve', activeId: 100, binsLeft: 5, binsRight: 5, amountX: 0n, amountY: 5n * 10n ** 6n });
  assert.deepEqual(yOnly.ids, [95, 96, 97, 98, 99, 100]);
  // tiny amounts: every listed bin still gets something (LB reverts on a bin that gets nothing)
  const tiny = buildDistribution({ strategy: 'bidask', activeId: 100, binsLeft: 20, binsRight: 20, amountX: 7n, amountY: 3n });
  const pv = previewAmounts(tiny, 7n, 3n);
  for (const b of pv.bins) assert.ok(b.amountX > 0n || b.amountY > 0n, `bin ${b.id} gets something`);
  assert.deepEqual(validateDistribution(tiny), []);
  assert.throws(() => buildDistribution({ strategy: 'spot', activeId: 1, binsLeft: 0, binsRight: 0, amountX: 0, amountY: 0 }), RangeError);
});

test('previewAmounts mirrors the pair: amount * share / 1e18, rest refunded', () => {
  const d = buildDistribution({ strategy: 'curve', activeId: 8389103, binsLeft: 10, binsRight: 10 });
  const p = previewAmounts(d, 1_000_000_000n, 3_441_666_143n);
  assert.equal(p.bins.length, 21);
  assert.equal(p.usedX + p.refundX, 1_000_000_000n);
  assert.ok(p.refundX < 21n && p.refundY < 21n);
});

test('input checks', () => {
  assert.throws(() => buildDistribution({ strategy: 'wave', activeId: 1, binsLeft: 1, binsRight: 1 }), RangeError);
  assert.throws(() => buildDistribution({ strategy: 'spot', activeId: 1.5, binsLeft: 1, binsRight: 1 }), TypeError);
  assert.throws(() => buildDistribution({ strategy: 'spot', activeId: 5, minId: 9, maxId: 3 }), RangeError);
  assert.throws(() => buildDistribution({ strategy: 'spot', activeId: 5, binsLeft: 10, binsRight: 0 }), RangeError, 'below id 0');
  assert.throws(() => buildDistribution({ strategy: 'spot', activeId: 5000, binsLeft: 200, binsRight: 200 }), RangeError, 'over maxBins');
  assert.equal(buildDistribution({ strategy: 'spot', activeId: 5000, binsLeft: 100, binsRight: 100 }).ids.length, 201);
  assert.equal(buildDistribution({ strategy: 'spot', activeId: 5000, binsLeft: 200, binsRight: 200, maxBins: 401 }).ids.length, 401);
  assert.throws(() => buildDistribution({ strategy: 'curve', activeId: 50, binsLeft: 1, binsRight: 1, edge: 1 }), RangeError);
  assert.deepEqual(resolveRange({ activeId: 10, binsLeft: 2, binsRight: 3 }), { minId: 8, maxId: 13 });
  assert.deepEqual(
    validateDistribution({ activeId: 10, deltaIds: [-1, 1], distributionX: [1n, 0n], distributionY: [0n, 1n] }),
    ['token X below the active bin at delta -1', 'token Y above the active bin at delta 1'],
  );
});

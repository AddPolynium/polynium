// node --test sdk/test/   (or: npm test, inside sdk/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  encodeParams, decodeParams, encodeCall, decodeResult, decodeCall, decodeLog, liquidityParameters, swapPath,
  withSlippage, withSlippageUp, readContract, VERSION_V2_2,
} from '../src/calls.js';
import { ABI, fn, event, eventByTopic } from '../src/abi.js';
import { buildDistribution } from '../src/strategy.js';

// Robinhood Chain: the TSLA stock token (18 dp) and USDG (6 dp); any addresses would do, these are real ones
const TSLA = '0x322F0929c4625eD5bAd873c95208D54E1c003b2d';
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const T = '0x1111111111111111111111111111111111111111';

// vectors from cast (foundry): cast calldata / cast abi-encode with the same arguments
const CAST_ADD = '0xa3c7271a0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000322f0929c4625ed5bad873c95208d54e1c003b2d0000000000000000000000005fc5360d0400a0fd4f2af552add042d716f1d16800000000000000000000000000000000000000000000000000000000000000190000000000000000000000000000000000000000000000008ac7230489e8000000000000000000000000000000000000000000000000000000000000d1b8d53d0000000000000000000000000000000000000000000000008963dd8c2c5e000000000000000000000000000000000000000000000000000000000000cf9ff1d300000000000000000000000000000000000000000000000000000000007fddf2000000000000000000000000000000000000000000000000000000000000000500000000000000000000000000000000000000000000000000000000000001e0000000000000000000000000000000000000000000000000000000000000026000000000000000000000000000000000000000000000000000000000000002e000000000000000000000000011111111111111111111111111111111111111110000000000000000000000001111111111111111111111111111111111111111000000000000000000000000000000000000000000000000000000006b1b53a80000000000000000000000000000000000000000000000000000000000000003ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000003000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006f05b59d3b2000000000000000000000000000000000000000000000000000006f05b59d3b20000000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000006f05b59d3b2000000000000000000000000000000000000000000000000000006f05b59d3b200000000000000000000000000000000000000000000000000000000000000000000';
const CAST_SWAP = '0x2a443fae0000000000000000000000000000000000000000000000000000000059682f00000000000000000000000000000000000000000000000000000000000000007b00000000000000000000000000000000000000000000000000000000000000a00000000000000000000000001111111111111111111111111111111111111111000000000000000000000000000000000000000000000000000000006b1b53a8000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000e0000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000190000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000000020000000000000000000000005fc5360d0400a0fd4f2af552add042d716f1d168000000000000000000000000322f0929c4625ed5bad873c95208d54e1c003b2d';
const CAST_TOKENS = '0x0000000000000000000000000000000000000000000000000000000000000080ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd6000000000000000000000000000000000000000000000000000000000000022000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000e00000000000000000000000005fc5360d0400a0fd4f2af552add042d716f1d1680000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000045553444700000000000000000000000000000000000000000000000000000000000000000000000000000000322f0929c4625ed5bad873c95208d54e1c003b2d00000000000000000000000000000000000000000000000000000000000000120000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000000454534c41000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004deadbeef00000000000000000000000000000000000000000000000000000000';

const TOKENS_PARAMS = [
  { type: 'tuple[]', components: [{ name: 'token', type: 'address' }, { name: 'decimals', type: 'uint8' }, { name: 'symbol', type: 'string' }] },
  { type: 'int24' }, { type: 'bytes' }, { type: 'bool' },
];

test('addLiquidity calldata equals cast', () => {
  const args = {
    tokenX: TSLA, tokenY: USDG, binStep: 25, amountX: 10n * 10n ** 18n, amountY: 3518551357n, amountXMin: 99n * 10n ** 17n,
    amountYMin: 3483365843n, activeIdDesired: 8379890, idSlippage: 5, deltaIds: [-1, 0, 1],
    distributionX: [0n, 5n * 10n ** 17n, 5n * 10n ** 17n], distributionY: [5n * 10n ** 17n, 5n * 10n ** 17n, 0n],
    to: T, refundTo: T, deadline: 1796953000,
  };
  assert.equal(encodeCall('LBRouter', 'addLiquidity', [args]), CAST_ADD);
  assert.equal(encodeCall(fn('LBRouter', 'addLiquidity'), { liquidityParameters: args }), CAST_ADD);
  const [back] = decodeCall(fn('LBRouter', 'addLiquidity'), CAST_ADD);
  assert.equal(back.tokenX, TSLA.toLowerCase());
  assert.deepEqual(back.deltaIds, [-1n, 0n, 1n]);
  assert.equal(back.amountY, 3518551357n);
});

test('swap calldata with a Path tuple equals cast', () => {
  const data = encodeCall('LBRouter', 'swapExactTokensForTokens', [1500000000n, 123, swapPath([USDG, TSLA], [25]), T, 1796953000]);
  assert.equal(data, CAST_SWAP);
  assert.equal(VERSION_V2_2, 3);
});

test('tuple arrays, strings, negative ints, bytes, bools round-trip and match cast', () => {
  const values = [[{ token: USDG, decimals: 6, symbol: 'USDG' }, [TSLA, 18, 'TSLA']], -42, '0xdeadbeef', true];
  assert.equal(encodeParams(TOKENS_PARAMS, values), CAST_TOKENS);
  const [tokens, i24, bytes, flag] = decodeParams(TOKENS_PARAMS, CAST_TOKENS);
  assert.deepEqual(tokens, [{ token: USDG.toLowerCase(), decimals: 6, symbol: 'USDG' }, { token: TSLA.toLowerCase(), decimals: 18, symbol: 'TSLA' }]);
  assert.equal(i24, -42);
  assert.equal(bytes, '0xdeadbeef');
  assert.equal(flag, true);
});

test('encoder refuses bad values', () => {
  assert.throws(() => encodeParams([{ type: 'uint8' }], [256]), RangeError);
  assert.throws(() => encodeParams([{ type: 'int8' }], [-129]), RangeError);
  assert.throws(() => encodeParams([{ type: 'address' }], ['0x123']), TypeError);
  assert.throws(() => encodeParams([{ type: 'uint256' }], [2 ** 60]), TypeError, 'unsafe Number');
  assert.throws(() => encodeParams([{ type: 'bytes32' }], ['0x00']), TypeError);
  assert.throws(() => encodeParams([{ type: 'uint256[2]' }], [[1]]), TypeError);
  assert.throws(() => encodeCall('LBRouter', 'nope', []), TypeError);
});

test('fixed arrays and nested dynamic tuples round-trip', () => {
  const params = [{ type: 'uint24[3]' }, { type: 'tuple', components: [{ name: 'a', type: 'uint256[]' }, { name: 'b', type: 'string' }] }];
  const vals = [[1, 2, 3], { a: [7n, 8n], b: 'ok' }];
  const out = decodeParams(params, encodeParams(params, vals));
  assert.deepEqual(out, [[1, 2, 3], { a: [7n, 8n], b: 'ok' }]);
});

test('decodeResult: one output is the value, several are an object', () => {
  const reserves = '0x' + (5n).toString(16).padStart(64, '0') + (9n).toString(16).padStart(64, '0');
  assert.deepEqual(decodeResult('LBPair', 'getReserves', reserves), { reserveX: 5n, reserveY: 9n });
  assert.equal(decodeResult('LBPair', 'getActiveId', '0x' + (8388608).toString(16).padStart(64, '0')), 8388608);
});

test('decodeLog on an LBPair Swap event', () => {
  const ev = event('LBPair', 'Swap');
  assert.equal(eventByTopic(ev.topic), ev);
  const sender = '0x' + '0'.repeat(24) + T.slice(2);
  const packed = (x, y) => (y << 128n) | x;
  const data = encodeParams(ev.inputs.filter((p) => !p.indexed), [
    8389103, '0x' + packed(1000n, 0n).toString(16).padStart(64, '0'), '0x' + packed(0n, 3441n).toString(16).padStart(64, '0'),
    0, '0x' + packed(3n, 0n).toString(16).padStart(64, '0'), '0x' + packed(0n, 0n).toString(16).padStart(64, '0'),
  ]);
  const log = decodeLog(ev, { topics: [ev.topic, sender, sender], data });
  assert.equal(log.sender, T.toLowerCase());
  assert.equal(log.id, 8389103);
  assert.equal(BigInt(log.amountsIn), 1000n);
});

test('liquidityParameters from a strategy and slippage helpers', () => {
  const dist = buildDistribution({ strategy: 'spot', activeId: 8379890, binsLeft: 2, binsRight: 2 });
  const p = liquidityParameters({ tokenX: TSLA, tokenY: USDG, binStep: 25, amountX: 1000n, amountY: 2000n, distribution: dist, to: T, deadline: 99 });
  assert.equal(p.activeIdDesired, 8379890n);
  assert.equal(p.amountXMin, 995n);
  assert.equal(p.refundTo, T);
  assert.ok(encodeCall('LBRouter', 'addLiquidity', [p]).startsWith(fn('LBRouter', 'addLiquidity').selector));
  assert.equal(withSlippage(10000n, 30), 9970n);
  assert.equal(withSlippageUp(10000n, 30), 10030n);
});

test('readContract over an EIP-1193 request function', async () => {
  const request = async ({ method, params }) => {
    assert.equal(method, 'eth_call');
    assert.equal(params[0].data, fn('PolyniumLens', 'getPairCount').selector);
    return '0x' + (3n).toString(16).padStart(64, '0');
  };
  assert.equal(await readContract(request, { address: T, contract: 'PolyniumLens', name: 'getPairCount' }), 3n);
});

test('abi.js: selectors unique per contract and matching their signatures (cast sig)', () => {
  for (const [name, frags] of Object.entries(ABI)) {
    const sels = frags.filter((f) => f.type === 'function').map((f) => f.selector);
    assert.equal(new Set(sels).size, sels.length, `${name} selectors unique`);
    for (const s of sels) assert.match(s, /^0x[0-9a-f]{8}$/);
  }
  assert.equal(fn('PolyniumLens', 'getPairs').selector, '0xf2364e91');
  assert.equal(fn('PolyniumLens', 'getBinsAround').selector, '0x85a57336');
  assert.equal(fn('LBRouter', 'swapExactTokensForTokens').selector, '0x2a443fae');
  assert.equal(fn('ERC20', 'approve').selector, '0x095ea7b3');
  assert.equal(fn('WNATIVE', 'deposit').selector, '0xd0e30db0');
  assert.equal(fn('Multicall3', 'aggregate3').selector, '0x82ad56cb');
  assert.equal(event('ERC20', 'Transfer').topic, '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
});

test('abi.js is generated from the current build (when contracts/out exists)', (t) => {
  const out = new URL('../../contracts/out/LBRouter.sol/LBRouter.json', import.meta.url);
  try {
    readFileSync(out);
  } catch {
    t.skip('contracts/out not built');
    return;
  }
  execFileSync('node', [fileURLToPath(new URL('../scripts/gen-abi.mjs', import.meta.url)), '--check'], { stdio: 'pipe' });
});

// cd agent && npm test
// The reference agent's local checks (checkPlan): a plan built by js/dlmm/agent.js passes; a plan that pays someone
// else, goes over the budget, widens the range, loosens slippage, sends ETH it should not, targets another contract
// or comes too soon is refused. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan } from './polynium-agent.mjs';
import { planRebalance, buildTransactions, normalizeRules } from './lib/dlmm/agent.js';
import { encodeCall, decodeCall, fn } from './lib/dlmm/calls.js';

const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const ROUTER = '0xc451ab41cfdff232223dfac5cd7bcb5fb9a0eba3';
const PAIR = '0x2cb45e894b099a80e501cdfcfa807d389d00c4b7';
const OWNER = '0x7b92be35b2c8c639af4362ee279b3118d7813e51';
const OTHER = '0x000000000000000000000000000000000000dead';
const NOW = 1_800_000_000;
const ACTIVE = 8368257;
const facts = { tokenX: WETH, tokenY: USDG, binStep: 10, wnative: WETH };
const pool = (activeId) => ({ pair: PAIR, binStep: 10, activeId, tokenX: { token: WETH, decimals: 18, symbol: 'WETH' }, tokenY: { token: USDG, decimals: 6, symbol: 'USDG' } });
const rules = normalizeRules({ defaults: { strategy: 'curve', binsLeft: 4, binsRight: 4, minIntervalSec: 600 }, pools: [{ pair: PAIR, maxAmountX: '50000000000000000', maxAmountY: '80000000' }] });
const rule = rules.pools[0];

function planned(decision = 'replace') {
  const bins = [];
  for (let id = ACTIVE - 4; id <= ACTIVE + 4; id++) bins.push({ id, balance: 1000n, amountX: 0n, amountY: 7_000_000n });
  const p = decision === 'replace'
    ? planRebalance({ pool: pool(ACTIVE + 12), bins, rules, now: NOW })
    : planRebalance({ pool: pool(ACTIVE), bins: [], rules, now: NOW });
  assert.equal(p.action, decision);
  const transactions = buildTransactions({ pool: pool(p.add.distribution.activeId), owner: OWNER, router: ROUTER, wnative: WETH, remove: p.remove, add: p.add, slippageBps: rule.slippageBps, idSlippage: rule.idSlippage, now: NOW });
  return { pair: PAIR, decision, transactions };
}
const check = (plan, extra = {}) => checkPlan({ plan, rule, owner: OWNER, router: ROUTER, facts, now: NOW, lastActionAt: null, ...extra });
const editAdd = (plan, change) => {
  const i = plan.transactions.findIndex((t) => t.data.startsWith(fn('LBRouter', 'addLiquidityNATIVE').selector));
  const a = decodeCall(fn('LBRouter', 'addLiquidityNATIVE'), plan.transactions[i].data)[0];
  change(a, plan.transactions[i]);
  plan.transactions[i].data = encodeCall('LBRouter', 'addLiquidityNATIVE', [a]);
  return plan;
};

test('a plan built inside the rules passes (replace and place)', () => {
  const r = planned('replace');
  assert.deepEqual(r.transactions.map((t) => t.data.slice(0, 10)), [fn('ERC20', 'approve').selector, fn('LBPair', 'approveForAll').selector, fn('LBRouter', 'removeLiquidityNATIVE').selector, fn('LBRouter', 'addLiquidityNATIVE').selector]);
  assert.deepEqual(check(r), []);
  assert.deepEqual(check(planned('place')), []);
});

test('refused: someone else gets the shares, the refund or the withdrawal', () => {
  assert.ok(check(editAdd(planned(), (a) => { a.to = OTHER; })).some((m) => /shares or the refund go to someone else/.test(m)));
  assert.ok(check(editAdd(planned(), (a) => { a.refundTo = OTHER; })).some((m) => /someone else/.test(m)));
  const p = planned();
  const i = p.transactions.findIndex((t) => t.data.startsWith(fn('LBRouter', 'removeLiquidityNATIVE').selector));
  const args = decodeCall(fn('LBRouter', 'removeLiquidityNATIVE'), p.transactions[i].data);
  args[6] = OTHER;
  p.transactions[i].data = encodeCall('LBRouter', 'removeLiquidityNATIVE', args);
  assert.ok(check(p).some((m) => /pays out to .* not to the owner/.test(m)));
});

test('refused: over the budget, wider than the rules, looser slippage, wrong ETH value', () => {
  assert.ok(check(editAdd(planned(), (a) => { a.amountY = 80_000_001n; })).some((m) => /over the budget/.test(m)));
  assert.ok(check(editAdd(planned(), (a) => { a.deltaIds = [...a.deltaIds, -5n]; a.distributionX = [...a.distributionX, 0n]; a.distributionY = [...a.distributionY, 0n]; })).some((m) => /outside binsLeft/.test(m)));
  assert.ok(check(editAdd(planned(), (a) => { a.amountYMin = 0n; })).some((m) => /looser than slippageBps/.test(m)));
  assert.ok(check(editAdd(planned(), (a) => { a.idSlippage = 40n; })).some((m) => /idSlippage/.test(m)));
  assert.ok(check(editAdd(planned(), (_, t) => { t.value = '1'; })).some((m) => /sends 1 wei of ETH/.test(m)));
  const big = planned('place');
  big.transactions[0].data = encodeCall('ERC20', 'approve', [ROUTER, 10n ** 30n]);
  assert.ok(check(big).some((m) => /approves more than the budget/.test(m)));
});

test('refused: another spender, another pool, another contract, a foreign call, out of order, too soon', () => {
  const a = planned('place');
  a.transactions[0].data = encodeCall('ERC20', 'approve', [OTHER, 1n]);
  assert.ok(check(a).some((m) => /not the Polynium router/.test(m)));
  const b = planned('place');
  b.transactions[1].to = OTHER;
  assert.ok(check(b).some((m) => /must go to the Polynium router/.test(m)));
  const c = planned('place');
  c.transactions.splice(1, 0, { to: USDG, data: encodeCall('ERC20', 'transfer', [OTHER, 5n]), value: '0', chainId: 4663 });
  assert.ok(check(c).some((m) => /not an approve, approveForAll, remove or add call/.test(m)));
  const d = planned();
  d.transactions.reverse();
  assert.ok(check(d).includes('the transactions are out of order'));
  const e = planned();
  e.pair = OTHER;
  assert.ok(check(e).some((m) => /the plan is for/.test(m)));
  assert.ok(check(planned(), { lastActionAt: NOW - 100 }).some((m) => /the rules ask for 600 s/.test(m)));
  const f = planned();
  f.transactions[0].chainId = 1;
  assert.ok(check(f).some((m) => /chain 1, not 4663/.test(m)));
  const g = planned();
  g.transactions = g.transactions.filter((t) => !t.data.startsWith(fn('LBRouter', 'removeLiquidityNATIVE').selector));
  assert.ok(check(g).some((m) => /a replace needs one removal/.test(m)));
});

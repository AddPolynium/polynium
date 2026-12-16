/*
 * js/dlmm/agent.js: the rules and the plan behind Agentic DLMM. Pure ES module, no I/O: api/mcp.js (plan_position,
 * plan_rebalance, get_position) and the reference agent in agent/ share it.
 *
 * The user writes rules first; nothing here acts outside them:
 *   which pools   pools: an allowlist of pair addresses
 *   how much      maxAmountX / maxAmountY: the most of each token the plan ever adds to a pool (raw units, strings)
 *   how wide      strategy (spot, curve, bidask) and binsLeft / binsRight around the active bin (at most 100 each)
 *   how often     trigger: bins outside the range before acting (default 0), minIntervalSec between actions
 *                 (default 3600); slippageBps (default 50) and idSlippage (default 5) bound every transaction
 *
 * planRebalance() decides, for one pool and one owner:
 *   hold     nothing to do, with the reason (in range, inside the trigger, waiting for the interval, too small ...)
 *   place    the owner holds no bins in the pool and the budget allows a deposit: add the budget (capped by the
 *            wallet's balances when they are given) in the rule's shape around the active bin
 *   replace  the active bin is out of the range by more than the trigger and the interval has passed: remove all of
 *            the owner's bins in the pool, then add back what the removal returns (capped by the budget) in the rule's
 *            shape around the current active bin
 * buildTransactions() turns a decision into unsigned transactions, in order, mirroring js/pool.js: an exact ERC20
 * approval when the router's allowance is short, approveForAll on the pair when the router may not move the shares
 * yet, removeLiquidity (removeLiquidityNATIVE when one side is WETH), addLiquidity (addLiquidityNATIVE when one side
 * is WETH, its amount sent as value), each with a 20 minute deadline and minimum amounts at the rule's slippage.
 * Nothing here signs or sends; the owner's own wallet or agent does.
 */

import { buildDistribution, previewAmounts, STRATEGIES } from './strategy.js';
import { encodeCall, liquidityParameters, withSlippage } from './calls.js';

export const CHAIN_ID = 4663;
export const MAX_BINS_PER_SIDE = 100;
export const MAX_POOLS = 20;
export const DEADLINE_SEC = 20 * 60; // js/chain.js deadline(): 20 minutes
export const GAS_KEEP = 10n ** 15n; // js/pool.js: 0.001 ETH stays in the wallet for gas when ETH is deposited
export const RULE_DEFAULTS = Object.freeze({ trigger: 0, minIntervalSec: 3600, slippageBps: 50, idSlippage: 5 });
const LIMITS = { trigger: [0, 1000], minIntervalSec: [60, 30 * 86400], slippageBps: [1, 500], idSlippage: [0, 50], binsLeft: [0, MAX_BINS_PER_SIDE], binsRight: [0, MAX_BINS_PER_SIDE] };
const POOL_KEYS = ['pair', 'strategy', 'binsLeft', 'binsRight', 'maxAmountX', 'maxAmountY', 'trigger', 'minIntervalSec', 'slippageBps', 'idSlippage'];
const TOP_KEYS = ['pools', 'defaults', 'version', 'note'];
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const MAX_U128 = (1n << 128n) - 1n;

export class RulesError extends Error {
  constructor(errors) {
    super(`the rules are not valid: ${errors.join('; ')}`);
    this.name = 'RulesError';
    this.errors = errors;
  }
}

// ------------------------------------------------------------------------------------------------------------------
// Rules
// ------------------------------------------------------------------------------------------------------------------

function strategyOf(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(/[\s_-]/g, '');
  return STRATEGIES.includes(s) ? s : null;
}
function intIn(v, [lo, hi]) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
}
function rawAmount(v) {
  if (typeof v === 'bigint') return v >= 0n && v <= MAX_U128 ? v : null;
  if (typeof v !== 'string' || !/^\d+$/.test(v.trim())) return null;
  const n = BigInt(v.trim());
  return n <= MAX_U128 ? n : null;
}

/**
 * Validates rules and fills the defaults. Accepts its own output (idempotent).
 *   { defaults?: { ...pool fields }, pools: [ "0xpair" | { pair: "0xpair", ...pool fields } ] }
 * Pool fields: strategy, binsLeft, binsRight, maxAmountX, maxAmountY, trigger, minIntervalSec, slippageBps, idSlippage.
 * strategy, binsLeft, binsRight and a budget (maxAmountX and/or maxAmountY, raw units as decimal strings, one of them
 * above zero) must be set for every pool, there or in defaults. A missing side of the budget is "0": none of that token.
 * @returns {{ pools: object[] }} one object per pool, pair lowercase, amounts as decimal strings
 * @throws {RulesError} listing every problem found
 */
export function normalizeRules(rules) {
  const errors = [];
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw new RulesError(['rules must be a JSON object like { "defaults": { ... }, "pools": [ ... ] }']);
  for (const k of Object.keys(rules)) if (!TOP_KEYS.includes(k)) errors.push(`unknown key "${k}" (rules take ${TOP_KEYS.slice(0, 2).join(' and ')})`);
  const defaults = rules.defaults ?? {};
  if (typeof defaults !== 'object' || Array.isArray(defaults) || defaults === null) errors.push('defaults must be an object');
  else for (const k of Object.keys(defaults)) if (!POOL_KEYS.includes(k) || k === 'pair') errors.push(`defaults: unknown key "${k}"`);
  const list = rules.pools;
  if (!Array.isArray(list) || !list.length) {
    errors.push('pools is required: a list of the pair addresses the agent may act on, e.g. ["0x2cb4..."]');
    throw new RulesError(errors);
  }
  if (list.length > MAX_POOLS) errors.push(`pools lists ${list.length} pools; at most ${MAX_POOLS}`);
  const seen = new Set();
  const pools = [];
  list.forEach((entry, i) => {
    const o = typeof entry === 'string' ? { pair: entry } : entry;
    const at = `pools[${i}]`;
    if (!o || typeof o !== 'object' || Array.isArray(o)) { errors.push(`${at} must be a pair address or an object with "pair"`); return; }
    for (const k of Object.keys(o)) if (!POOL_KEYS.includes(k)) errors.push(`${at}: unknown key "${k}"`);
    const pair = typeof o.pair === 'string' ? o.pair.trim() : '';
    if (!ADDR.test(pair)) { errors.push(`${at}: pair must be a pair address (0x and 40 hex digits), got ${JSON.stringify(o.pair)}`); return; }
    const key = pair.toLowerCase();
    if (seen.has(key)) errors.push(`${at}: ${pair} is listed twice`);
    seen.add(key);
    const get = (k) => (o[k] !== undefined ? o[k] : defaults && typeof defaults === 'object' ? defaults[k] : undefined);
    const r = { pair: key };
    const strategy = strategyOf(get('strategy'));
    if (get('strategy') === undefined) errors.push(`${at}: strategy is required (spot, curve or bidask), in the pool or in defaults`);
    else if (!strategy) errors.push(`${at}: strategy must be spot, curve or bidask, got ${JSON.stringify(get('strategy'))}`);
    r.strategy = strategy;
    for (const k of ['binsLeft', 'binsRight']) {
      const v = get(k);
      if (v === undefined) { errors.push(`${at}: ${k} is required (0 to ${MAX_BINS_PER_SIDE} bins), in the pool or in defaults`); continue; }
      const n = intIn(v, LIMITS[k]);
      if (n === null) errors.push(`${at}: ${k} must be a whole number of bins from 0 to ${MAX_BINS_PER_SIDE}, got ${JSON.stringify(v)}`);
      r[k] = n;
    }
    let budget = 0n;
    for (const k of ['maxAmountX', 'maxAmountY']) {
      const v = get(k);
      if (v === undefined || v === null) { r[k] = '0'; continue; }
      const n = rawAmount(v);
      if (n === null) { errors.push(`${at}: ${k} must be a raw token amount as a string of digits, like "1000000" for 1 USDG (6 decimals), got ${JSON.stringify(v)}`); r[k] = '0'; continue; }
      r[k] = n.toString();
      budget += n;
    }
    if (budget === 0n && !errors.some((e) => e.startsWith(`${at}: max`))) errors.push(`${at}: set a budget: maxAmountX and/or maxAmountY above zero (raw units, as strings)`);
    for (const k of ['trigger', 'minIntervalSec', 'slippageBps', 'idSlippage']) {
      const v = get(k);
      if (v === undefined || v === null) { r[k] = RULE_DEFAULTS[k]; continue; }
      const n = intIn(v, LIMITS[k]);
      if (n === null) errors.push(`${at}: ${k} must be a whole number from ${LIMITS[k][0]} to ${LIMITS[k][1]}, got ${JSON.stringify(v)}`);
      r[k] = n ?? RULE_DEFAULTS[k];
    }
    pools.push(r);
  });
  if (errors.length) throw new RulesError(errors);
  return { pools };
}

/** The normalized rule for a pair, or null when the pair is not in the allowlist. */
export function ruleFor(rules, pair) {
  const key = String(pair || '').toLowerCase();
  return normalizeRules(rules).pools.find((p) => p.pair === key) || null;
}

// ------------------------------------------------------------------------------------------------------------------
// Position
// ------------------------------------------------------------------------------------------------------------------

/** What a share balance in a bin is worth, as PolyniumLens._userBin and LBPair's burn compute it (rounded down). */
export function userBinAmounts({ reserveX, reserveY, totalSupply }, balance) {
  const s = BigInt(totalSupply), b = BigInt(balance);
  if (s === 0n) return { amountX: 0n, amountY: 0n };
  return { amountX: (BigInt(reserveX) * b) / s, amountY: (BigInt(reserveY) * b) / s };
}

/**
 * Where the active bin sits against the bins held. lo / hi are the lowest and highest bins held; distance is how many
 * bins the active bin is outside [lo, hi] (0 inside); side is 'below' (the active bin is under the range, so every
 * bin held is above it and holds token X) or 'above' (over the range: every bin holds token Y), null inside.
 */
export function rangeStatus({ activeId, bins }) {
  const a = Number(activeId);
  const ids = (bins || []).filter((b) => b.balance === undefined || BigInt(b.balance) > 0n).map((b) => Number(b.id));
  if (!ids.length) return { hasPosition: false, activeId: a, inRange: false, lo: null, hi: null, bins: 0, distance: null, side: null };
  const lo = Math.min(...ids), hi = Math.max(...ids);
  const side = a < lo ? 'below' : a > hi ? 'above' : null;
  return { hasPosition: true, activeId: a, inRange: side === null, lo, hi, bins: ids.length, distance: side === 'below' ? lo - a : side === 'above' ? a - hi : 0, side };
}

// ------------------------------------------------------------------------------------------------------------------
// The decision
// ------------------------------------------------------------------------------------------------------------------

const min = (a, b) => (a < b ? a : b);

/**
 * @param {object} o
 * @param {object} o.pool   { pair, tokenX: { token, decimals, symbol }, tokenY, binStep, activeId } (PolyniumLens.getPair)
 * @param {object[]} o.bins the owner's bins in the pool: { id, balance, amountX, amountY } (PolyniumLens.getUserBins)
 * @param {object} o.rules  rules (normalizeRules input or output)
 * @param {number} o.now    unix seconds
 * @param {number} [o.lastActionAt]  unix seconds of the agent's last place or replace in this pool
 * @param {{ x: bigint, y: bigint }} [o.balances]  what the wallet can spend of each token (place only)
 * @returns {{ action: 'hold'|'place'|'replace', reason: string, pair: string, status: object, rule: object|null,
 *   nextActionAt?: number, remove?: object, add?: object }}
 */
export function planRebalance({ pool, bins, rules, now, lastActionAt, balances }) {
  const pair = String(pool.pair).toLowerCase();
  const rule = ruleFor(rules, pair);
  const status = rangeStatus({ activeId: pool.activeId, bins });
  const hold = (reason, extra = {}) => ({ action: 'hold', reason, pair, status, rule, ...extra });
  if (!rule) return hold('this pool is not in the rules allowlist');
  if (!Number.isFinite(Number(now))) throw new TypeError('now (unix seconds) is required');
  const last = lastActionAt === undefined || lastActionAt === null || lastActionAt === '' ? null : Number(lastActionAt);
  if (last !== null && !Number.isFinite(last)) throw new TypeError('lastActionAt must be unix seconds');
  const waitUntil = last === null ? null : last + rule.minIntervalSec;
  const waiting = waitUntil !== null && Number(now) < waitUntil;
  const maxX = BigInt(rule.maxAmountX), maxY = BigInt(rule.maxAmountY);
  const X = pool.tokenX, Y = pool.tokenY;
  const shape = (amountX, amountY) => buildDistribution({ strategy: rule.strategy, activeId: Number(pool.activeId), binsLeft: rule.binsLeft, binsRight: rule.binsRight, amountX, amountY });

  if (!status.hasPosition) {
    let ax = maxX, ay = maxY;
    if (balances) {
      ax = min(ax, BigInt(balances.x ?? 0));
      ay = min(ay, BigInt(balances.y ?? 0));
      if (ax < 0n) ax = 0n;
      if (ay < 0n) ay = 0n;
    }
    if (ax === 0n && ay === 0n) return hold(`no position in this pool, and the wallet holds none of the budgeted ${maxX > 0n ? X.symbol : ''}${maxX > 0n && maxY > 0n ? ' or ' : ''}${maxY > 0n ? Y.symbol : ''} to place`);
    if (waiting) return hold(`no position in this pool; the last action was less than ${rule.minIntervalSec} s ago, next one allowed at ${waitUntil}`, { nextActionAt: waitUntil });
    let distribution;
    try { distribution = shape(ax, ay); } catch (e) { return hold(`no position in this pool, but the budget is too small to place (${e.message})`); }
    return { action: 'place', reason: `no position in this pool: place the budget as ${rule.strategy} over ${distribution.ids.length} bins around active bin ${pool.activeId}`, pair, status, rule, add: { amountX: ax, amountY: ay, distribution } };
  }

  if (status.inRange) return hold(`in range: active bin ${status.activeId} is inside ${status.lo}..${status.hi}`);
  if (status.distance <= rule.trigger) return hold(`out of range by ${status.distance} bin${status.distance === 1 ? '' : 's'} (${status.side} the range), within the trigger of ${rule.trigger}`);
  if (waiting) return hold(`out of range by ${status.distance} bins (${status.side} the range), but the last action was less than ${rule.minIntervalSec} s ago; next one allowed at ${waitUntil}`, { nextActionAt: waitUntil });

  const held = bins.filter((b) => b.balance === undefined || BigInt(b.balance) > 0n).sort((a, b) => Number(a.id) - Number(b.id));
  const expectedX = held.reduce((s, b) => s + BigInt(b.amountX), 0n);
  const expectedY = held.reduce((s, b) => s + BigInt(b.amountY), 0n);
  const remove = { ids: held.map((b) => Number(b.id)), amounts: held.map((b) => BigInt(b.balance)), expectedX, expectedY };
  const ax = min(expectedX, maxX), ay = min(expectedY, maxY);
  if (ax === 0n && ay === 0n) {
    return hold(`out of range by ${status.distance} bins, but the removal would return only ${expectedX > 0n ? X.symbol : Y.symbol}, which the budget does not allow to add back; nothing is removed`);
  }
  let distribution;
  try { distribution = shape(ax, ay); } catch (e) {
    return hold(`out of range by ${status.distance} bins, but what the removal returns is too small to place again (${e.message}); nothing is removed`);
  }
  return {
    action: 'replace',
    reason: `out of range by ${status.distance} bin${status.distance === 1 ? '' : 's'} (${status.side} the range, trigger ${rule.trigger}): remove ${held.length} bins and place what comes back as ${rule.strategy} around active bin ${pool.activeId}`,
    pair, status, rule, remove, add: { amountX: ax, amountY: ay, distribution },
  };
}

// ------------------------------------------------------------------------------------------------------------------
// Unsigned transactions
// ------------------------------------------------------------------------------------------------------------------

/** Exact decimal string of a raw amount. */
export function formatUnits(raw, decimals) {
  const v = BigInt(raw), d = Number(decimals);
  const s = (v < 0n ? -v : v).toString().padStart(d + 1, '0');
  const f = d ? s.slice(s.length - d).replace(/0+$/, '') : '';
  return (v < 0n ? '-' : '') + (s.slice(0, s.length - d) || '0') + (f ? '.' + f : '');
}
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
const symOf = (t, wnative) => (same(t.token, wnative) ? 'ETH' : t.symbol);
const amt = (raw, t, wnative) => `${formatUnits(raw, t.decimals)} ${symOf(t, wnative)}`;
const tx = (to, data, value, description) => ({ to: String(to).toLowerCase(), data, value: BigInt(value).toString(), chainId: CHAIN_ID, description });

/** ERC20.approve(spender, amount): an exact approval, as js/chain.js approve() sends it. */
export function approveTx({ token, spender, amount }) {
  return tx(token.token, encodeCall('ERC20', 'approve', [spender, BigInt(amount)]), 0n,
    `Approve the Polynium router ${spender} to spend exactly ${formatUnits(amount, token.decimals)} ${token.symbol} (the amount the deposit takes)`);
}

/** LBPair.approveForAll(router, true): lets the router move the owner's pool shares, as js/pool.js does before a removal. */
export function approveForAllTx({ pool, router }) {
  return tx(pool.pair, encodeCall('LBPair', 'approveForAll', [router, true]), 0n,
    `Let the Polynium router ${router} move your ${pool.tokenX.symbol}/${pool.tokenY.symbol} pool shares (approveForAll on the pair, needed once before a removal)`);
}

/** LBRouter.removeLiquidity, or removeLiquidityNATIVE when one side is WETH (that side comes back as ETH). */
export function removeTx({ pool, router, wnative, ids, amounts, expectedX, expectedY, slippageBps, to, deadline }) {
  const X = pool.tokenX, Y = pool.tokenY;
  const mx = withSlippage(expectedX, slippageBps), my = withSlippage(expectedY, slippageBps);
  const idsB = ids.map(BigInt), amountsB = amounts.map(BigInt);
  const what = `Remove all of your liquidity from ${ids.length} bin${ids.length === 1 ? '' : 's'} (${Math.min(...ids)}..${Math.max(...ids)}) of ${X.symbol}/${Y.symbol}: ${amt(expectedX, X, wnative)} and ${amt(expectedY, Y, wnative)} expected, at least ${amt(mx, X, wnative)} and ${amt(my, Y, wnative)} (${slippageBps / 100}% slippage)`;
  if (same(X.token, wnative) || same(Y.token, wnative)) {
    const nativeX = same(X.token, wnative);
    const tok = nativeX ? Y : X, minTok = nativeX ? my : mx, minNat = nativeX ? mx : my;
    return tx(router, encodeCall('LBRouter', 'removeLiquidityNATIVE', [tok.token, Number(pool.binStep), minTok, minNat, idsB, amountsB, to, BigInt(deadline)]), 0n, what);
  }
  return tx(router, encodeCall('LBRouter', 'removeLiquidity', [X.token, Y.token, Number(pool.binStep), mx, my, idsB, amountsB, to, BigInt(deadline)]), 0n, what);
}

/** LBRouter.addLiquidity, or addLiquidityNATIVE when one side is WETH (that side is sent as ETH value). */
export function addTx({ pool, router, wnative, distribution, amountX, amountY, slippageBps, idSlippage, to, deadline, strategy }) {
  const X = pool.tokenX, Y = pool.tokenY;
  const ax = BigInt(amountX), ay = BigInt(amountY);
  const params = liquidityParameters({ tokenX: X.token, tokenY: Y.token, binStep: pool.binStep, amountX: ax, amountY: ay, distribution, to, deadline, slippageBps, idSlippage });
  const nativeX = same(X.token, wnative), nativeY = same(Y.token, wnative);
  const value = nativeX ? ax : nativeY ? ay : 0n;
  const d = distribution;
  const what = `Add ${amt(ax, X, wnative)} and ${amt(ay, Y, wnative)} as ${strategy || d.strategy} over ${d.ids.length} bin${d.ids.length === 1 ? '' : 's'} (${Math.min(...d.ids)}..${Math.max(...d.ids)}) around active bin ${d.activeId}, refused if the active bin moves more than ${params.idSlippage} bins or less than ${(10000 - slippageBps) / 100}% of each amount goes in${value > 0n ? `; ${formatUnits(value, 18)} ETH is sent as value and wrapped by the router` : ''}`;
  return tx(router, encodeCall('LBRouter', nativeX || nativeY ? 'addLiquidityNATIVE' : 'addLiquidity', [params]), value, what);
}

/**
 * The unsigned transactions for a plan, in the order they must be sent:
 *   approve (each non-WETH token the add takes, when the allowance is short), approveForAll (before a removal, when
 *   the router is not approved yet), remove, add.
 * @param {object} o
 * @param {object} o.pool  as for planRebalance
 * @param {string} o.owner receives the shares, the withdrawn tokens and any refund
 * @param {string} o.router  @param {string} o.wnative  the router's WETH
 * @param {object} [o.remove]  planRebalance().remove
 * @param {object} [o.add]     planRebalance().add
 * @param {number} o.slippageBps  @param {number} o.idSlippage
 * @param {bigint} [o.allowanceX]  @param {bigint} [o.allowanceY]  the owner's ERC20 allowances to the router
 * @param {boolean} [o.approvedForAll]  LBPair.isApprovedForAll(owner, router)
 * @param {number} o.now  unix seconds (deadline = now + 20 minutes)
 */
export function buildTransactions({ pool, owner, router, wnative, remove, add, slippageBps, idSlippage, allowanceX = 0n, allowanceY = 0n, approvedForAll = false, now, strategy }) {
  const deadline = Math.floor(Number(now)) + DEADLINE_SEC;
  const out = [];
  if (add) {
    const X = pool.tokenX, Y = pool.tokenY;
    if (!same(X.token, wnative) && BigInt(add.amountX) > 0n && BigInt(allowanceX) < BigInt(add.amountX)) out.push(approveTx({ token: X, spender: router, amount: add.amountX }));
    if (!same(Y.token, wnative) && BigInt(add.amountY) > 0n && BigInt(allowanceY) < BigInt(add.amountY)) out.push(approveTx({ token: Y, spender: router, amount: add.amountY }));
  }
  if (remove) {
    if (!approvedForAll) out.push(approveForAllTx({ pool, router }));
    out.push(removeTx({ pool, router, wnative, ...remove, slippageBps, to: owner, deadline }));
  }
  if (add) out.push(addTx({ pool, router, wnative, distribution: add.distribution, amountX: add.amountX, amountY: add.amountY, slippageBps, idSlippage, to: owner, deadline, strategy }));
  return out;
}

/** Per-bin amounts of an add, for a preview: [{ id, amountX, amountY }] plus what the pair would refund. */
export function previewAdd(add) {
  return previewAmounts(add.distribution, add.amountX, add.amountY);
}

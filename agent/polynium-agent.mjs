#!/usr/bin/env node
/*
 * polynium-agent.mjs: the reference agent for Agentic DLMM on Polynium (Robinhood Chain, chain 4663).
 *
 * Every pass, for each pool in your rules file, it asks Polynium's MCP server (plan_rebalance) what to do, checks the
 * answer against the same rules on this machine, and then either prints the transactions it would send (the default,
 * a dry run) or, with --send, signs them with your key and sends them in order, waiting for each receipt.
 *
 *   node polynium-agent.mjs --rules rules.json --owner 0xYourWallet --once        one dry-run pass
 *   PRIVATE_KEY=0x... node polynium-agent.mjs --rules rules.json --send          signs and sends, every 300 s
 *
 * Flags: --rules <file> (default ./rules.json)   --once   --every <seconds> (default 300)   --send
 *        --mcp <url> (default https://polynium.app/api/mcp, or env POLYNIUM_MCP)
 *        --rpc <url> (default https://rpc.mainnet.chain.robinhood.com, or env RPC_URL)
 *        --state <file> (default polynium-agent.state.json next to the rules file)
 *        --owner <address> (the wallet to plan for in a dry run without a key)   --router <address>   --help
 *
 * The key is read from the PRIVATE_KEY environment variable, used to sign on this machine, and never printed, logged,
 * written or sent anywhere. The MCP server only ever sees the owner address, the pool and the rules.
 * Every line of output is one JSON object (JSON lines).
 *
 * Local checks before anything is sent, independent of the MCP answer: the pool is in your allowlist; the interval
 * since this agent's last action in that pool has passed; the pair's tokens and bin step are read from the chain over
 * your RPC and the factory confirms it is a Polynium pair; every transaction is one of approve, approveForAll,
 * removeLiquidity(NATIVE) or addLiquidity(NATIVE), goes to the pair's tokens, the pair or the Polynium router, pays
 * out only to your own address, adds no more than your budget, stays inside binsLeft / binsRight and your slippage,
 * and sends ETH value only with a WETH deposit of the same amount.
 */
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPublicClient, createWalletClient, http, defineChain, getAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { normalizeRules, CHAIN_ID } from './lib/dlmm/agent.js';
import { decodeCall, encodeCall, decodeResult, fn } from './lib/dlmm/calls.js';

const VERSION = '1.0.0';
const DEFAULT_MCP = 'https://polynium.app/api/mcp';
const DEFAULT_RPC = 'https://rpc.mainnet.chain.robinhood.com';
const DEFAULT_ROUTER = '0xC451Ab41cfdFF232223DfAc5cd7Bcb5fb9A0EBA3'; // LBRouter, data/deployments.json

// ------------------------------------------------------------------------------------------------------------------
// Output: one JSON object per line. Nothing here ever receives the key.
// ------------------------------------------------------------------------------------------------------------------
const log = (event, fields = {}) => process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, ...fields }) + '\n');
const fail = (msg) => { log('error', { message: msg }); process.exit(1); };

// ------------------------------------------------------------------------------------------------------------------
// Options
// ------------------------------------------------------------------------------------------------------------------
function options(argv) {
  const o = { once: false, send: false, every: 300 };
  const take = (i) => { if (i + 1 >= argv.length) fail(`${argv[i]} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--once') o.once = true;
    else if (a === '--send') o.send = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (['--rules', '--every', '--mcp', '--rpc', '--state', '--owner', '--router'].includes(a)) { o[a.slice(2)] = take(i); i++; }
    else fail(`unknown option ${a} (see --help)`);
  }
  o.rules = resolve(o.rules || 'rules.json');
  o.state = resolve(o.state || join(dirname(o.rules), 'polynium-agent.state.json'));
  o.mcp = o.mcp || process.env.POLYNIUM_MCP || DEFAULT_MCP;
  o.rpc = o.rpc || process.env.RPC_URL || DEFAULT_RPC;
  o.every = Number(o.every);
  if (!Number.isFinite(o.every) || o.every < 30) fail('--every must be at least 30 seconds');
  return o;
}
const HELP = `polynium-agent ${VERSION}: Agentic DLMM reference agent (dry run unless --send)
  --rules <file>    rules JSON (default ./rules.json; see rules.example.json)
  --once            one pass, then exit
  --every <sec>     seconds between passes (default 300)
  --send            sign with PRIVATE_KEY (env) and send; without it nothing is sent
  --owner <addr>    the wallet to plan for in a dry run without a key
  --mcp <url>       MCP endpoint (default ${DEFAULT_MCP})
  --rpc <url>       Robinhood Chain RPC for checks and sending (default ${DEFAULT_RPC})
  --state <file>    where lastActionAt per pool is kept (default next to the rules file)
  --router <addr>   the Polynium router the transactions must go to (default ${DEFAULT_ROUTER})`;

// ------------------------------------------------------------------------------------------------------------------
// MCP client: plain JSON-RPC over HTTP POST (Polynium's server is stateless Streamable HTTP with JSON answers)
// ------------------------------------------------------------------------------------------------------------------
let rpcId = 0;
async function mcp(url, method, params) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    signal: AbortSignal.timeout(45_000),
  });
  if (r.status !== 200) throw new Error(`MCP ${method}: HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`MCP ${method}: ${j.error.message}`);
  return j.result;
}
async function tool(url, name, args) {
  for (let attempt = 1; ; attempt++) {
    const res = await mcp(url, 'tools/call', { name, arguments: args });
    const text = res?.content?.[0]?.text ?? '';
    // the server could not reach the chain this time and says so: two more tries, 5 s apart
    if (res.isError && /Try again in a few seconds/.test(text) && attempt < 3) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    if (res.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  }
}

// ------------------------------------------------------------------------------------------------------------------
// State: lastActionAt per owner and pool, written atomically
// ------------------------------------------------------------------------------------------------------------------
function loadState(file) {
  if (!existsSync(file)) return { version: 1, owners: {} };
  try { const s = JSON.parse(readFileSync(file, 'utf8')); return s && s.owners ? s : { version: 1, owners: {} }; } catch { fail(`the state file ${file} is not valid JSON; move it away to start fresh`); }
}
function saveState(file, state) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, file);
}

// ------------------------------------------------------------------------------------------------------------------
// Local checks on a plan, against the rules on this machine and the chain read over our own RPC
// ------------------------------------------------------------------------------------------------------------------
const SEL = Object.fromEntries([
  ['approve', fn('ERC20', 'approve')], ['approveForAll', fn('LBPair', 'approveForAll')],
  ['removeLiquidity', fn('LBRouter', 'removeLiquidity')], ['removeLiquidityNATIVE', fn('LBRouter', 'removeLiquidityNATIVE')],
  ['addLiquidity', fn('LBRouter', 'addLiquidity')], ['addLiquidityNATIVE', fn('LBRouter', 'addLiquidityNATIVE')],
].map(([k, f]) => [f.selector, { name: k, f }]));
const lc = (a) => String(a || '').toLowerCase();

/** The pair's tokens and bin step, read on chain; the factory behind the router must list it as a Polynium pair. */
async function pairFacts(pub, router, pair) {
  const read = async (address, contract, name, args = []) => decodeResult(fn(contract, name), await pub.request({ method: 'eth_call', params: [{ to: address, data: encodeCall(contract, name, args) }, 'latest'] }));
  const [tokenX, tokenY, binStep, wnative, factory] = await Promise.all([
    read(pair, 'LBPair', 'getTokenX'), read(pair, 'LBPair', 'getTokenY'), read(pair, 'LBPair', 'getBinStep'),
    read(router, 'LBRouter', 'getWNATIVE'), read(router, 'LBRouter', 'getFactory'),
  ]);
  const info = await read(factory, 'LBFactory', 'getLBPairInformation', [tokenX, tokenY, binStep]);
  if (lc(info.LBPair) !== lc(pair)) throw new Error(`${pair} is not the Polynium pair for its tokens and bin step`);
  return { tokenX: lc(tokenX), tokenY: lc(tokenY), binStep: Number(binStep), wnative: lc(wnative) };
}

/** Problems with a plan; empty when every transaction is what the rules allow. */
export function checkPlan({ plan, rule, owner, router, facts, now, lastActionAt }) {
  const p = [];
  const R = lc(router), O = lc(owner), P = lc(rule.pair);
  if (lc(plan.pair) !== P) p.push(`the plan is for ${plan.pair}, not ${rule.pair}`);
  if (!['place', 'replace'].includes(plan.decision)) p.push(`unexpected decision ${plan.decision}`);
  if (lastActionAt != null && now < lastActionAt + rule.minIntervalSec) p.push(`the last action here was ${now - lastActionAt} s ago; the rules ask for ${rule.minIntervalSec} s`);
  const txs = Array.isArray(plan.transactions) ? plan.transactions : [];
  if (!txs.length) p.push('no transactions in the plan');
  const order = [];
  const maxX = BigInt(rule.maxAmountX), maxY = BigInt(rule.maxAmountY);
  const nativeX = facts.tokenX === facts.wnative, nativeY = facts.tokenY === facts.wnative;
  txs.forEach((t, i) => {
    const at = `transaction ${i + 1}`;
    if (Number(t.chainId) !== CHAIN_ID) p.push(`${at}: chain ${t.chainId}, not ${CHAIN_ID}`);
    const s = SEL[String(t.data || '').slice(0, 10).toLowerCase()];
    if (!s) { p.push(`${at}: not an approve, approveForAll, remove or add call`); return; }
    let args;
    try { args = decodeCall(s.f, t.data); } catch (e) { p.push(`${at}: calldata does not decode (${e.message})`); return; }
    const value = BigInt(t.value || 0);
    order.push(s.name);
    const to = lc(t.to);
    switch (s.name) {
      case 'approve': {
        const [spender, amount] = args;
        if (to !== facts.tokenX && to !== facts.tokenY) p.push(`${at}: approves a token that is not in this pool`);
        if (lc(spender) !== R) p.push(`${at}: approves ${spender}, not the Polynium router`);
        if (amount > (to === facts.tokenX ? maxX : maxY)) p.push(`${at}: approves more than the budget`);
        break;
      }
      case 'approveForAll':
        if (to !== P || lc(args[0]) !== R || args[1] !== true) p.push(`${at}: approveForAll must be on this pair, for the router`);
        break;
      case 'removeLiquidity':
      case 'removeLiquidityNATIVE': {
        if (to !== R) p.push(`${at}: a removal must go to the Polynium router`);
        if (s.name === 'removeLiquidity') {
          if (lc(args[0]) !== facts.tokenX || lc(args[1]) !== facts.tokenY || args[2] !== facts.binStep) p.push(`${at}: removes from another pool`);
          if (lc(args[7]) !== O) p.push(`${at}: pays out to ${args[7]}, not to the owner`);
        } else {
          const tok = nativeX ? facts.tokenY : facts.tokenX;
          if (!(nativeX || nativeY) || lc(args[0]) !== tok || args[1] !== facts.binStep) p.push(`${at}: removes from another pool`);
          if (lc(args[6]) !== O) p.push(`${at}: pays out to ${args[6]}, not to the owner`);
        }
        break;
      }
      case 'addLiquidity':
      case 'addLiquidityNATIVE': {
        const a = args[0];
        if (to !== R) p.push(`${at}: a deposit must go to the Polynium router`);
        if (lc(a.tokenX) !== facts.tokenX || lc(a.tokenY) !== facts.tokenY || Number(a.binStep) !== facts.binStep) p.push(`${at}: deposits into another pool`);
        if (lc(a.to) !== O || lc(a.refundTo) !== O) p.push(`${at}: the shares or the refund go to someone else`);
        if (a.amountX > maxX) p.push(`${at}: adds ${a.amountX} of token X, over the budget ${maxX}`);
        if (a.amountY > maxY) p.push(`${at}: adds ${a.amountY} of token Y, over the budget ${maxY}`);
        if (a.deltaIds.some((d) => d < -BigInt(rule.binsLeft) || d > BigInt(rule.binsRight))) p.push(`${at}: bins outside binsLeft ${rule.binsLeft} / binsRight ${rule.binsRight}`);
        if (a.idSlippage > BigInt(rule.idSlippage)) p.push(`${at}: idSlippage ${a.idSlippage} is looser than the rules (${rule.idSlippage})`);
        const floor = (v) => (v * BigInt(10000 - rule.slippageBps)) / 10000n;
        if (a.amountXMin < floor(a.amountX) || a.amountYMin < floor(a.amountY)) p.push(`${at}: minimum amounts are looser than slippageBps ${rule.slippageBps}`);
        if (a.deadline > BigInt(now + 3600)) p.push(`${at}: the deadline is more than an hour away`);
        const want = s.name === 'addLiquidityNATIVE' ? (nativeX ? a.amountX : nativeY ? a.amountY : -1n) : 0n;
        if (want < 0n) p.push(`${at}: addLiquidityNATIVE on a pool without WETH`);
        if (value !== want) p.push(`${at}: sends ${value} wei of ETH; the deposit needs ${want < 0n ? 0n : want}`);
        break;
      }
      default:
    }
    if (!s.name.startsWith('addLiquidity') && value !== 0n) p.push(`${at}: sends ETH with a call that takes none`);
  });
  // approvals first, then approveForAll, then at most one removal, then exactly one deposit, last
  const rank = { approve: 0, approveForAll: 1, removeLiquidity: 2, removeLiquidityNATIVE: 2, addLiquidity: 3, addLiquidityNATIVE: 3 };
  for (let i = 1; i < order.length; i++) if (rank[order[i]] < rank[order[i - 1]]) p.push('the transactions are out of order');
  const adds = order.filter((n) => n.startsWith('addLiquidity')).length, removes = order.filter((n) => n.startsWith('removeLiquidity')).length;
  if (adds !== 1) p.push(`expected one deposit, found ${adds}`);
  if (plan.decision === 'place' && removes) p.push('a place must not remove anything');
  if (plan.decision === 'replace' && removes !== 1) p.push(`a replace needs one removal, found ${removes}`);
  return [...new Set(p)];
}

// ------------------------------------------------------------------------------------------------------------------
// One pass
// ------------------------------------------------------------------------------------------------------------------
async function sendAll({ pub, wallet, account, txs, pair }) {
  const hashes = [];
  for (const [i, t] of txs.entries()) {
    const req = { account, to: getAddress(t.to), data: t.data, value: BigInt(t.value || 0) };
    let gas;
    try { gas = await pub.estimateGas(req); } catch (e) {
      log('stopped', { pair, i: i + 1, reason: `transaction ${i + 1} would fail, so it was not sent: ${short(e)}` });
      return { hashes, ok: false };
    }
    const hash = await wallet.sendTransaction({ ...req, gas: gas + gas / 4n + 10_000n });
    log('sent', { pair, i: i + 1, of: txs.length, hash, description: t.description });
    hashes.push(hash);
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    log('receipt', { pair, i: i + 1, hash, status: rc.status, block: Number(rc.blockNumber), gasUsed: rc.gasUsed.toString() });
    if (rc.status !== 'success') { log('stopped', { pair, i: i + 1, reason: 'reverted on chain; the transactions after it were not sent' }); return { hashes, ok: false }; }
  }
  return { hashes, ok: true };
}
const short = (e) => String(e?.shortMessage || e?.message || e).split('\n')[0].slice(0, 300);

async function pass(ctx) {
  const { o, rules, owner, state, pub, wallet, account } = ctx;
  const mine = (state.owners[owner] ||= { pools: {} }).pools;
  for (const rule of rules.pools) {
    const pair = rule.pair;
    const last = mine[pair]?.lastActionAt ?? null;
    let plan;
    try {
      plan = await tool(o.mcp, 'plan_rebalance', { pair, owner, rules, ...(last != null ? { lastActionAt: last } : {}) });
    } catch (e) { log('error', { pair, message: short(e) }); continue; }
    const pos = plan.position || {};
    log('plan', {
      pair, name: plan.name, decision: plan.decision, reason: plan.reason, activeId: pos.activeId, hasPosition: pos.hasPosition, inRange: pos.inRange,
      ...(pos.range ? { range: `${pos.range.lo}..${pos.range.hi}` } : {}), ...(pos.outside ? { outside: pos.outside } : {}),
      ...(plan.remove ? { remove: { bins: plan.remove.bins, expectedX: plan.remove.expectedX, expectedY: plan.remove.expectedY } } : {}),
      ...(plan.add ? { add: { strategy: plan.add.strategy, amountX: plan.add.amountX, amountY: plan.add.amountY, bins: `${plan.add.minId}..${plan.add.maxId}` } } : {}),
    });
    if (plan.decision === 'hold') continue;

    const now = Math.floor(Date.now() / 1000);
    let problems;
    try {
      const facts = await pairFacts(pub, o.router, pair);
      problems = checkPlan({ plan, rule, owner, router: o.router, facts, now, lastActionAt: last });
    } catch (e) { problems = [`could not check the pair on chain: ${short(e)}`]; }
    if (problems.length) { log('refused', { pair, decision: plan.decision, problems }); continue; }
    log('checked', { pair, decision: plan.decision, transactions: plan.transactions.length, checks: 'allowlist, interval, pair on chain, calls, recipients, budget, width, slippage, value' });

    if (!o.send) {
      plan.transactions.forEach((t, i) => log('would_send', { pair, i: i + 1, of: plan.transactions.length, to: t.to, value: t.value, description: t.description, data: t.data }));
      continue;
    }
    const r = await sendAll({ pub, wallet, account, txs: plan.transactions, pair }).catch((e) => { log('error', { pair, message: short(e) }); return { hashes: [], ok: false }; });
    if (r.hashes.length) {
      mine[pair] = { lastActionAt: Math.floor(Date.now() / 1000), lastDecision: plan.decision, result: r.ok ? 'done' : 'partial', txs: r.hashes };
      saveState(o.state, state);
    }
    log(r.ok ? 'done' : 'incomplete', { pair, decision: plan.decision, txs: r.hashes.length });
  }
}

// ------------------------------------------------------------------------------------------------------------------
// Main
// ------------------------------------------------------------------------------------------------------------------
async function main() {
  const o = options(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP + '\n'); return; }
  o.router = lc(o.router || DEFAULT_ROUTER);
  if (!/^0x[0-9a-f]{40}$/.test(o.router)) fail('--router must be an address');
  if (!existsSync(o.rules)) fail(`no rules file at ${o.rules} (copy rules.example.json and edit it)`);
  let rules;
  try { rules = normalizeRules(JSON.parse(readFileSync(o.rules, 'utf8'))); } catch (e) { fail(e.errors ? e.message : `the rules file is not valid JSON: ${e.message}`); }

  // the key stays in this process: it is turned into an account and never printed or passed on
  let account = null;
  const key = process.env.PRIVATE_KEY;
  if (key) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(key.trim())) fail('PRIVATE_KEY must be 0x and 64 hex digits');
    account = privateKeyToAccount(key.trim());
  }
  if (o.send && !account) fail('--send needs PRIVATE_KEY in the environment');
  let owner = o.owner ? lc(o.owner) : account ? lc(account.address) : null;
  if (!owner || !/^0x[0-9a-f]{40}$/.test(owner)) fail('give --owner <address> for a dry run, or set PRIVATE_KEY');
  if (account && lc(account.address) !== owner) fail('--owner is not the address of PRIVATE_KEY');

  const chain = defineChain({ id: CHAIN_ID, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [o.rpc] } } });
  const pub = createPublicClient({ chain, transport: http(o.rpc, { retryCount: 3, timeout: 30_000 }), pollingInterval: 1_000 });
  const wallet = account ? createWalletClient({ account, chain, transport: http(o.rpc, { retryCount: 1, timeout: 30_000 }) }) : null;
  const chainId = await pub.getChainId().catch((e) => fail(`the RPC ${o.rpc} did not answer: ${short(e)}`));
  if (chainId !== CHAIN_ID) fail(`the RPC answers as chain ${chainId}, not Robinhood Chain (${CHAIN_ID})`);

  const init = await mcp(o.mcp, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'polynium-agent', version: VERSION } }).catch((e) => fail(`the MCP server at ${o.mcp} did not answer: ${short(e)}`));
  const tools = (await mcp(o.mcp, 'tools/list', {})).tools.map((t) => t.name);
  if (!tools.includes('plan_rebalance')) fail(`the MCP server at ${o.mcp} has no plan_rebalance tool (version ${init?.serverInfo?.version})`);

  const state = loadState(o.state);
  log('start', { agent: VERSION, mode: o.send ? 'send' : 'dry run', owner, pools: rules.pools.map((r) => r.pair), mcp: o.mcp, server: init?.serverInfo?.version, rpc: o.rpc, chainId, state: o.state, every: o.once ? 'once' : o.every });
  // Ctrl-C between passes stops at once; during a pass it stops after the transactions under way
  let stop = false, busy = false, wake = null;
  process.on('SIGINT', () => {
    if (!busy) { log('end', { reason: 'SIGINT' }); process.exit(0); }
    stop = true;
    log('stopping', { reason: 'SIGINT, after the current pass' });
  });
  for (;;) {
    busy = true;
    await pass({ o, rules, owner, state, pub, wallet, account });
    busy = false;
    if (o.once || stop) break;
    await new Promise((r) => { wake = setTimeout(r, o.every * 1000); });
  }
  clearTimeout(wake);
  log('end', {});
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => fail(short(e)));
}

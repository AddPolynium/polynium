#!/usr/bin/env node
/*
 * agent/examples/fork-run.mjs: runs the reference agent in --send mode against a local anvil fork of Robinhood Chain
 * and writes its JSON-lines output to agent/examples/fork-run.log. tools/agent-fork.sh starts the fork and a local MCP
 * server pointed at it, then runs this:
 *   node agent/examples/fork-run.mjs --rpc http://127.0.0.1:8746 --mcp http://127.0.0.1:<port>/api/mcp
 *
 * FORK ONLY. It refuses any RPC that is not an anvil node answering as chain 4663. The agent signs with a dev key made
 * for this run in memory (viem generatePrivateKey): funded on the fork only (anvil_setBalance, USDG moved from a holder
 * by impersonation), never written to disk, never printed, and checked to be absent from the log.
 *
 *   0. agent pass (dry run): no position yet; it prints the place it would send
 *   1. agent pass (--send): no position yet, so it places the budget (Spot, 4 bins each side)
 *   2. a trader (impersonated) adds depth above the range and buys ETH until the active bin is above the range
 *   3. after the rules' 60 s interval, agent pass (--send): out of range, so it replaces
 *   4. agent pass (dry run): in range, so it holds
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encodeCall, readContract, liquidityParameters, swapPath } from '../lib/dlmm/calls.js';
import { buildDistribution } from '../lib/dlmm/strategy.js';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const RPC = arg('--rpc'), MCP = arg('--mcp');
const OUT = arg('--out') || fileURLToPath(new URL('./fork-run.log', import.meta.url));
const AGENT = fileURLToPath(new URL('../polynium-agent.mjs', import.meta.url));
const DEP = JSON.parse(readFileSync(new URL('../../data/deployments.json', import.meta.url), 'utf8'));
const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const HOLDER = '0x52e65b17fb6e5ba00ed806f37afcd2daa50271ca'; // Uniswap v3 WETH/USDG: USDG is moved from it on the fork only
const PAIR_STEP = 10;
if (!RPC || !MCP) { console.error('usage: fork-run.mjs --rpc <anvil url> --mcp <local MCP url>'); process.exit(1); }

let n = 0;
async function rpc(method, params = []) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
const hex = (v) => '0x' + BigInt(v).toString(16);
const view = (address, contract, name, args = []) => readContract(({ method, params }) => rpc(method, params), { address, contract, name, args });
async function send(from, to, data, value = 0n) {
  const hash = await rpc('eth_sendTransaction', [{ from, to, data, value: hex(value) }]);
  for (let i = 0; i < 1200; i++) {
    const rc = await rpc('eth_getTransactionReceipt', [hash]);
    if (rc) { if (rc.status !== '0x1') throw new Error(`fork transaction to ${to} reverted`); return rc; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no receipt for ${hash}`);
}
const deadline = async () => Number((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp) + 3600;

// ---------------------------------------------------------------- fork only
const client = String(await rpc('web3_clientVersion'));
if (!/anvil/i.test(client) || Number(await rpc('eth_chainId')) !== 4663) { console.error(`refused: ${RPC} is not an anvil fork of chain 4663 (${client})`); process.exit(1); }
const forkBlock = Number(await rpc('eth_blockNumber'));

const KEY = generatePrivateKey(); // this run only, in memory
const OWNER = privateKeyToAccount(KEY).address.toLowerCase();
const TRADER = '0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(20))).toString('hex');
for (const a of [OWNER, TRADER]) if ((await rpc('eth_getCode', [a, 'latest'])) !== '0x') throw new Error(`${a} has code`);
await rpc('anvil_setBalance', [OWNER, hex(5n * 10n ** 18n)]);
await rpc('anvil_setBalance', [TRADER, hex(100n * 10n ** 18n)]);
await rpc('anvil_impersonateAccount', [HOLDER]);
await rpc('anvil_setBalance', [HOLDER, hex(10n ** 18n)]);
await send(HOLDER, USDG, encodeCall('ERC20', 'transfer', [OWNER, 200n * 10n ** 6n]));
await send(HOLDER, USDG, encodeCall('ERC20', 'transfer', [TRADER, 3000n * 10n ** 6n]));
await rpc('anvil_stopImpersonatingAccount', [HOLDER]);
await rpc('anvil_impersonateAccount', [TRADER]);
const PAIR = (await view(DEP.factory, 'LBFactory', 'getLBPairInformation', [WETH, USDG, PAIR_STEP])).LBPair;
// warm the fork: the reads the MCP server makes, once with no timeout, so anvil holds that state locally
await view(DEP.lens, 'PolyniumLens', 'getPairs', [0, 100]);
await view(DEP.lens, 'PolyniumLens', 'getNonEmptyBins', [PAIR, 0, 16777215, 1001]);
await view(DEP.multicall3, 'Multicall3', 'getEthBalance', [OWNER]);
await view(PAIR, 'LBPair', 'isApprovedForAll', [OWNER, DEP.router]);
await view(USDG, 'ERC20', 'allowance', [OWNER, DEP.router]);

const dir = mkdtempSync(join(tmpdir(), 'polynium-agent-fork-'));
const rulesFile = join(dir, 'rules.json');
writeFileSync(rulesFile, JSON.stringify({
  note: 'fork run: Spot, 4 bins each side, 0.02 ETH and 30 USDG at most, act as soon as the active bin leaves the range, at most once a minute',
  defaults: { strategy: 'spot', binsLeft: 4, binsRight: 4, trigger: 0, minIntervalSec: 60 },
  pools: [{ pair: PAIR, maxAmountX: '20000000000000000', maxAmountY: '30000000' }],
}, null, 2));

const lines = [];
const note = (step, fields = {}) => lines.push(JSON.stringify({ t: new Date().toISOString(), event: 'fork-run', step, ...fields }));
function agent(extra, withKey) {
  return new Promise((ok, bad) => {
    const env = { ...process.env, POLYNIUM_MCP: '', RPC_URL: '' };
    delete env.PRIVATE_KEY;
    if (withKey) env.PRIVATE_KEY = KEY;
    const args = [AGENT, '--rules', rulesFile, '--once', '--mcp', MCP, '--rpc', RPC, ...(withKey ? [] : ['--owner', OWNER]), ...extra];
    const p = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    p.on('close', (code) => (code === 0 ? ok(out.trim().split('\n').filter(Boolean)) : bad(new Error(`agent exited ${code}`))));
  });
}
const decisions = (ls) => ls.map((l) => JSON.parse(l)).filter((e) => e.event === 'plan').map((e) => e.decision);

try {
  note('setup', {
    what: 'Reference agent on a local anvil fork of Robinhood Chain, chain 4663: nothing here was sent to Robinhood Chain.',
    forkBlock, owner: OWNER, pair: PAIR,
    key: 'a dev key generated in memory for this run, funded on the fork only (5 ETH, 200 USDG); it never appears in this log',
    rules: JSON.parse(readFileSync(rulesFile, 'utf8')),
  });

  note('pass 0: agent --once, dry run (the default: nothing is sent)');
  const p0 = await agent([], false);
  lines.push(...p0);
  if (decisions(p0)[0] !== 'place' || !p0.some((l) => JSON.parse(l).event === 'would_send')) throw new Error('pass 0 did not print a place');

  note('pass 1: agent --once --send (no position yet)');
  const p1 = await agent(['--send'], true);
  lines.push(...p1);
  if (decisions(p1)[0] !== 'place' || !p1.some((l) => JSON.parse(l).event === 'done')) throw new Error('pass 1 did not place');
  const pos1 = (await view(DEP.lens, 'PolyniumLens', 'getUserBinsAround', [PAIR, OWNER, 50, 50])).bins.map((b) => Number(b.id));
  const lo = Math.min(...pos1), hi = Math.max(...pos1);

  // a trader moves the market: ETH depth above the range, then buys ETH with USDG until the active bin is hi + 8
  const a0 = Number(await view(PAIR, 'LBPair', 'getActiveId'));
  const depth = buildDistribution({ strategy: 'spot', activeId: a0, minId: hi + 1, maxId: hi + 15, amountX: 3n * 10n ** 17n, amountY: 0n });
  const lp = liquidityParameters({ tokenX: WETH, tokenY: USDG, binStep: PAIR_STEP, amountX: 3n * 10n ** 17n, amountY: 0n, distribution: depth, to: TRADER, deadline: await deadline() });
  await send(TRADER, DEP.router, encodeCall('LBRouter', 'addLiquidityNATIVE', [lp]), 3n * 10n ** 17n);
  const target = hi + 8;
  const bins = await view(DEP.lens, 'PolyniumLens', 'getBins', [PAIR, a0, target]);
  const out = bins.filter((b) => b.id < target).reduce((s, b) => s + BigInt(b.reserveX), 0n) + BigInt(bins.find((b) => b.id === target).reserveX) / 2n;
  const q = await view(DEP.router, 'LBRouter', 'getSwapIn', [PAIR, out, false]);
  await send(TRADER, USDG, encodeCall('ERC20', 'approve', [DEP.router, BigInt(q.amountIn)]));
  await send(TRADER, DEP.router, encodeCall('LBRouter', 'swapExactTokensForTokens', [BigInt(q.amountIn), 0n, swapPath([USDG, WETH], [PAIR_STEP]), TRADER, await deadline()]));
  const a1 = Number(await view(PAIR, 'LBPair', 'getActiveId'));
  note('market moved (fork only)', { by: 'an impersonated trader: ETH depth above the range, then a USDG to ETH swap', usdgIn: (Number(q.amountIn) / 1e6).toFixed(6), activeIdBefore: a0, activeIdAfter: a1, agentRange: `${lo}..${hi}` });
  if (!(a1 > hi + 4)) throw new Error(`the active bin ${a1} did not clear the range ${lo}..${hi}`);

  // the rules allow one action a minute: wait it out
  const st = JSON.parse(readFileSync(join(dir, 'polynium-agent.state.json'), 'utf8'));
  const last = st.owners[OWNER].pools[PAIR.toLowerCase()].lastActionAt;
  const wait = Math.max(0, last + 61 - Math.floor(Date.now() / 1000));
  note('waiting for minIntervalSec', { seconds: wait });
  await new Promise((r) => setTimeout(r, wait * 1000));

  note('pass 2: agent --once --send (the active bin is above the range)');
  const p2 = await agent(['--send'], true);
  lines.push(...p2);
  if (decisions(p2)[0] !== 'replace' || !p2.some((l) => JSON.parse(l).event === 'done')) throw new Error('pass 2 did not replace');

  note('pass 3: agent --once, dry run (back in range)');
  const p3 = await agent([], false);
  lines.push(...p3);
  if (decisions(p3)[0] !== 'hold') throw new Error('pass 3 did not hold');

  const pos2 = (await view(DEP.lens, 'PolyniumLens', 'getUserBinsAround', [PAIR, OWNER, 50, 50])).bins;
  const ids2 = pos2.map((b) => Number(b.id)), a2 = Number(await view(PAIR, 'LBPair', 'getActiveId'));
  const oldLeft = await view(PAIR, 'LBPair', 'balanceOfBatch', [pos1.map(() => OWNER), pos1]);
  note('result', {
    oldRange: `${lo}..${hi}`, oldBinsNowHeld: oldLeft.filter((b) => BigInt(b) > 0n).length,
    newRange: `${Math.min(...ids2)}..${Math.max(...ids2)}`, activeId: a2, inRange: a2 >= Math.min(...ids2) && a2 <= Math.max(...ids2),
  });
  if (oldLeft.some((b) => BigInt(b) > 0n) || !(a2 >= Math.min(...ids2) && a2 <= Math.max(...ids2))) throw new Error('the replaced position is not where it should be');

  const text = lines.join('\n').split(dir).join('<tmp>') + '\n'; // the run's temporary folder, not this machine's path
  if (text.toLowerCase().includes(KEY.slice(2).toLowerCase())) throw new Error('the key would be in the log: not written');
  writeFileSync(OUT, text);
  console.error(`fork run ok: ${lines.length} lines written to ${OUT}`);
} finally {
  await rpc('anvil_stopImpersonatingAccount', [TRADER]).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}

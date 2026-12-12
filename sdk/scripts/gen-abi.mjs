#!/usr/bin/env node
/*
 * sdk/scripts/gen-abi.mjs: writes sdk/src/abi.js from the forge artifacts in contracts/out (run `forge build` first).
 *
 *   node sdk/scripts/gen-abi.mjs           write sdk/src/abi.js
 *   node sdk/scripts/gen-abi.mjs --check   exit 1 if sdk/src/abi.js is out of date
 *
 * Each function fragment carries its 4-byte selector (from forge's methodIdentifiers) and each event its topic
 * (keccak of the signature, from `cast keccak`), so the browser never needs keccak.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'contracts/out');
const TARGET = join(ROOT, 'sdk/src/abi.js');

// contract -> [artifact, functions (null = every function), events, functions to leave out]
const PICK = {
  LBFactory: ['LBFactory.sol/LBFactory.json', [
    'owner', 'getFeeRecipient', 'getFlashLoanFee', 'getLBPairImplementation', 'getMinBinStep', 'getNumberOfLBPairs',
    'getLBPairAtIndex', 'getNumberOfQuoteAssets', 'getQuoteAssetAtIndex', 'isQuoteAsset', 'getLBPairInformation',
    'getPreset', 'getAllBinSteps', 'getOpenBinSteps', 'getAllLBPairs', 'createLBPair',
  ], ['LBPairCreated', 'PresetSet', 'PresetOpenStateChanged', 'QuoteAssetAdded', 'QuoteAssetRemoved']],
  LBPair: ['LBPair.sol/LBPair.json', [
    'getFactory', 'getTokenX', 'getTokenY', 'getBinStep', 'getReserves', 'getActiveId', 'getBin', 'getNextNonEmptyBin',
    'getProtocolFees', 'getStaticFeeParameters', 'getVariableFeeParameters', 'getLBHooksParameters', 'getPriceFromId',
    'getIdFromPrice', 'getSwapIn', 'getSwapOut', 'name', 'symbol', 'totalSupply', 'balanceOf', 'balanceOfBatch',
    'isApprovedForAll', 'approveForAll', 'collectProtocolFees',
  ], ['Swap', 'DepositedToBins', 'WithdrawnFromBins', 'CompositionFees', 'CollectedProtocolFees', 'TransferBatch',
    'ApprovalForAll', 'FlashLoan', 'StaticFeeParametersSet']],
  LBRouter: ['LBRouter.sol/LBRouter.json', null, [], ['sweep', 'sweepLBToken']],
  LBQuoter: ['LBQuoter.sol/LBQuoter.json', ['findBestPathFromAmountIn', 'findBestPathFromAmountOut', 'getFactoryV2_2', 'getRouterV2_2'], []],
  PolyniumLens: ['PolyniumLens.sol/PolyniumLens.json', null, []],
  ERC20: ['ERC20.sol/ERC20Mock.json', ['name', 'symbol', 'decimals', 'totalSupply', 'balanceOf', 'allowance', 'approve',
    'transfer', 'transferFrom'], ['Transfer', 'Approval']],
  WNATIVE: ['WNATIVE.sol/WNATIVE.json', ['deposit', 'withdraw'], []],
};

// Multicall3 (0xcA11bde05977b3631167028862bE2a173976CA11 on Robinhood Chain): only the batch call and a native balance read.
const MULTICALL3 = [
  { type: 'function', name: 'aggregate3', stateMutability: 'payable',
    inputs: [{ name: 'calls', type: 'tuple[]', components: [
      { name: 'target', type: 'address' }, { name: 'allowFailure', type: 'bool' }, { name: 'callData', type: 'bytes' }] }],
    outputs: [{ name: 'returnData', type: 'tuple[]', components: [
      { name: 'success', type: 'bool' }, { name: 'returnData', type: 'bytes' }] }] },
  { type: 'function', name: 'getEthBalance', stateMutability: 'view',
    inputs: [{ name: 'addr', type: 'address' }], outputs: [{ name: 'balance', type: 'uint256' }] },
];

function canonical(p) {
  if (p.type.startsWith('tuple')) return `(${p.components.map(canonical).join(',')})${p.type.slice(5)}`;
  return p.type;
}
const signature = (f) => `${f.name}(${f.inputs.map(canonical).join(',')})`;

function clean(p) {
  const o = { name: p.name, type: p.type };
  if (p.indexed !== undefined) o.indexed = p.indexed;
  if (p.components) o.components = p.components.map(clean);
  return o;
}

const keccak = (s) => execFileSync('cast', ['keccak', s], { encoding: 'utf8' }).trim().toLowerCase();

function build() {
  const out = {};
  for (const [contract, [file, fnNames, evNames, skip = []]] of Object.entries(PICK)) {
    const art = JSON.parse(readFileSync(join(OUT, file), 'utf8'));
    const frags = [];
    const fns = art.abi.filter((x) => x.type === 'function' && (fnNames ? fnNames.includes(x.name) : !skip.includes(x.name)));
    if (fnNames) {
      for (const n of fnNames) if (!fns.some((f) => f.name === n)) throw new Error(`${contract}.${n} not in ${file}`);
    }
    for (const f of fns.sort((a, b) => a.name.localeCompare(b.name))) {
      const sig = signature(f);
      const sel = art.methodIdentifiers[sig];
      if (!sel) throw new Error(`no selector for ${contract}.${sig}`);
      frags.push({ type: 'function', name: f.name, stateMutability: f.stateMutability, inputs: f.inputs.map(clean),
        outputs: f.outputs.map(clean), selector: '0x' + sel });
    }
    for (const n of evNames) {
      const e = art.abi.find((x) => x.type === 'event' && x.name === n);
      if (!e) throw new Error(`event ${contract}.${n} not in ${file}`);
      frags.push({ type: 'event', name: e.name, anonymous: e.anonymous, inputs: e.inputs.map(clean), topic: keccak(signature(e)) });
    }
    out[contract] = frags;
  }
  out.Multicall3 = MULTICALL3.map((f) => ({ ...f, selector: keccak(signature(f)).slice(0, 10) }));
  return out;
}

function render(abi) {
  const body = Object.entries(abi)
    .map(([k, frags]) => `  ${k}: [\n${frags.map((f) => `    ${JSON.stringify(f)},`).join('\n')}\n  ],`)
    .join('\n');
  return `/*
 * sdk/src/abi.js: ABI fragments for Polynium's contracts (Liquidity Book v2.2 fork + PolyniumLens), ERC20, WETH
 * and Multicall3. GENERATED by sdk/scripts/gen-abi.mjs from contracts/out; do not edit by hand.
 * Function fragments carry \`selector\`, event fragments \`topic\`, so calls.js needs no keccak.
 */

export const ABI = Object.freeze({
${body}
});

function list(contract) {
  const frags = typeof contract === 'string' ? ABI[contract] : contract;
  if (!frags) throw new TypeError(\`unknown contract \${contract}\`);
  return frags;
}

/** The function fragment \`name\` of a contract (a key of ABI, or a fragment array). */
export function fn(contract, name) {
  const f = list(contract).find((x) => x.type === 'function' && x.name === name);
  if (!f) throw new TypeError(\`\${typeof contract === 'string' ? contract : 'contract'} has no function \${name}\`);
  return f;
}

/** The event fragment \`name\` of a contract. */
export function event(contract, name) {
  const e = list(contract).find((x) => x.type === 'event' && x.name === name);
  if (!e) throw new TypeError(\`\${typeof contract === 'string' ? contract : 'contract'} has no event \${name}\`);
  return e;
}

/** The event fragment of a log's first topic, searched across the given contracts (default: all). */
export function eventByTopic(topic, contracts = Object.keys(ABI)) {
  const t = String(topic).toLowerCase();
  for (const c of contracts) {
    const e = ABI[c].find((x) => x.type === 'event' && x.topic === t);
    if (e) return e;
  }
  return null;
}
`;
}

const text = render(build());
if (process.argv.includes('--check')) {
  const cur = readFileSync(TARGET, 'utf8');
  if (cur !== text) {
    console.error('sdk/src/abi.js is out of date: run node sdk/scripts/gen-abi.mjs');
    process.exit(1);
  }
  console.log('sdk/src/abi.js is up to date');
} else {
  writeFileSync(TARGET, text);
  console.log(`wrote ${TARGET}`);
}

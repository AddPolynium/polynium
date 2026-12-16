/*
 * js/dlmm/calls.js: a small ABI codec and call builders for Polynium's contracts. Pure ES module, no dependencies
 * (no viem, no ethers), so a page can load it with a plain <script type="module">.
 *
 * Covers what the router, quoter, pair, factory, lens and ERC20 use: uintN, intN, address, bool, bytesN, bytes,
 * string, T[], T[k] and tuples (nested to any depth). Selectors and event topics come precomputed in abi.js, so
 * no keccak is needed at run time.
 *
 * Values in:  integers as BigInt, Number or decimal string; addresses as 0x hex; bytes as 0x hex; tuples as an
 *             array in component order or an object keyed by component name.
 * Values out: uintN/intN with N <= 48 as Number (ids, bin steps, decimals, fee parameters), wider ones as BigInt;
 *             addresses lowercase 0x hex; bytes/bytesN 0x hex; tuples as objects keyed by component name; a function
 *             with one output decodes to that value, with several to an object keyed by output name.
 */

import { ABI, fn } from './abi.js';

const MAX_UINT256 = (1n << 256n) - 1n;
const enc = new TextEncoder();
const dec = new TextDecoder();

// ------------------------------------------------------------------------------------------------------------------
// Types
// ------------------------------------------------------------------------------------------------------------------

function parse(param) {
  const type = param.type;
  const arr = /^(.*)\[(\d*)\]$/.exec(type);
  if (arr) {
    return { kind: 'array', inner: parse({ ...param, type: arr[1] }), length: arr[2] === '' ? null : Number(arr[2]) };
  }
  if (type === 'tuple') {
    return { kind: 'tuple', components: (param.components || []).map((c) => ({ name: c.name, t: parse(c) })) };
  }
  let m;
  if ((m = /^(u?)int(\d*)$/.exec(type))) return { kind: m[1] ? 'uint' : 'int', size: Number(m[2] || 256) };
  if (type === 'address') return { kind: 'address' };
  if (type === 'bool') return { kind: 'bool' };
  if (type === 'string') return { kind: 'string' };
  if (type === 'bytes') return { kind: 'bytes' };
  if ((m = /^bytes(\d+)$/.exec(type))) return { kind: 'fixedbytes', size: Number(m[1]) };
  throw new TypeError(`unsupported ABI type ${type}`);
}

function dynamic(t) {
  if (t.kind === 'string' || t.kind === 'bytes') return true;
  if (t.kind === 'array') return t.length === null || dynamic(t.inner);
  if (t.kind === 'tuple') return t.components.some((c) => dynamic(c.t));
  return false;
}

function headSize(t) {
  if (dynamic(t)) return 32;
  if (t.kind === 'tuple') return t.components.reduce((a, c) => a + headSize(c.t), 0);
  if (t.kind === 'array') return t.length * headSize(t.inner);
  return 32;
}

// ------------------------------------------------------------------------------------------------------------------
// Encoding
// ------------------------------------------------------------------------------------------------------------------

function toBig(v, what) {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new TypeError(`${what}: ${v} is not a safe integer (pass a BigInt)`);
    return BigInt(v);
  }
  if (typeof v === 'string' && /^-?(0x[0-9a-fA-F]+|\d+)$/.test(v.trim())) {
    const s = v.trim();
    return s.startsWith('-') ? -BigInt(s.slice(1)) : BigInt(s);
  }
  if (typeof v === 'boolean') return v ? 1n : 0n;
  throw new TypeError(`${what}: expected an integer, got ${typeof v} ${v}`);
}

function word(n) {
  return n.toString(16).padStart(64, '0');
}

function hexBody(v, what) {
  if (typeof v !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(v)) throw new TypeError(`${what}: expected 0x hex bytes, got ${v}`);
  return v.slice(2).toLowerCase();
}

function padRight(h) {
  const rem = h.length % 64;
  return rem === 0 ? h : h + '0'.repeat(64 - rem);
}

function encodeValue(t, v, path) {
  switch (t.kind) {
    case 'uint': {
      const n = toBig(v, path);
      if (n < 0n || n >= 1n << BigInt(t.size)) throw new RangeError(`${path}: ${n} does not fit uint${t.size}`);
      return word(n);
    }
    case 'int': {
      const n = toBig(v, path);
      const lim = 1n << BigInt(t.size - 1);
      if (n < -lim || n >= lim) throw new RangeError(`${path}: ${n} does not fit int${t.size}`);
      return word(n < 0n ? (MAX_UINT256 + 1n + n) : n);
    }
    case 'address': {
      if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new TypeError(`${path}: expected an address, got ${v}`);
      return v.slice(2).toLowerCase().padStart(64, '0');
    }
    case 'bool':
      if (typeof v !== 'boolean') throw new TypeError(`${path}: expected a boolean, got ${v}`);
      return word(v ? 1n : 0n);
    case 'fixedbytes': {
      const h = hexBody(v, path);
      if (h.length !== t.size * 2) throw new TypeError(`${path}: expected bytes${t.size}, got ${h.length / 2} bytes`);
      return padRight(h);
    }
    case 'bytes':
    case 'string': {
      const h = t.kind === 'bytes' ? hexBody(v, path) : Array.from(enc.encode(String(v)), (b) => b.toString(16).padStart(2, '0')).join('');
      return word(BigInt(h.length / 2)) + padRight(h);
    }
    case 'array': {
      if (!Array.isArray(v)) throw new TypeError(`${path}: expected an array`);
      if (t.length !== null && v.length !== t.length) throw new TypeError(`${path}: expected ${t.length} items, got ${v.length}`);
      const body = encodeSeq(v.map(() => t.inner), v, path);
      return t.length === null ? word(BigInt(v.length)) + body : body;
    }
    case 'tuple': {
      const vals = Array.isArray(v) ? v : t.components.map((c) => {
        if (!(c.name in v)) throw new TypeError(`${path}: missing field ${c.name}`);
        return v[c.name];
      });
      if (vals.length !== t.components.length) throw new TypeError(`${path}: expected ${t.components.length} fields`);
      return encodeSeq(t.components.map((c) => c.t), vals, path, t.components.map((c) => c.name));
    }
    default:
      throw new TypeError(`unsupported kind ${t.kind}`);
  }
}

function encodeSeq(types, values, path = '', names = []) {
  let offset = types.reduce((a, t) => a + headSize(t), 0);
  const heads = [];
  const tails = [];
  types.forEach((t, i) => {
    const p = `${path}.${names[i] || i}`;
    if (dynamic(t)) {
      const tail = encodeValue(t, values[i], p);
      heads.push(word(BigInt(offset)));
      tails.push(tail);
      offset += tail.length / 2;
    } else {
      heads.push(encodeValue(t, values[i], p));
    }
  });
  return heads.join('') + tails.join('');
}

/** ABI-encodes values for a list of ABI params ([{ type, components? }]); returns 0x hex. */
export function encodeParams(params, values) {
  if (values.length !== params.length) throw new TypeError(`expected ${params.length} values, got ${values.length}`);
  return '0x' + encodeSeq(params.map(parse), values, '', params.map((p) => p.name));
}

// ------------------------------------------------------------------------------------------------------------------
// Decoding
// ------------------------------------------------------------------------------------------------------------------

function readWord(h, at) {
  const s = h.slice(at * 2, at * 2 + 64);
  if (s.length !== 64) throw new RangeError(`ABI data too short at byte ${at}`);
  return BigInt('0x' + s);
}

function readOffset(h, at) {
  const n = readWord(h, at);
  if (n > BigInt(h.length)) throw new RangeError(`bad ABI offset ${n} at byte ${at}`);
  return Number(n);
}

function decodeAt(t, h, at) {
  switch (t.kind) {
    case 'uint': {
      const n = readWord(h, at) & ((1n << BigInt(t.size)) - 1n);
      return t.size <= 48 ? Number(n) : n;
    }
    case 'int': {
      let n = readWord(h, at);
      if (n >> 255n) n -= MAX_UINT256 + 1n;
      return t.size <= 48 ? Number(n) : n;
    }
    case 'address':
      return '0x' + h.slice(at * 2 + 24, at * 2 + 64);
    case 'bool':
      return readWord(h, at) !== 0n;
    case 'fixedbytes':
      return '0x' + h.slice(at * 2, at * 2 + t.size * 2);
    case 'bytes':
    case 'string': {
      const len = readOffset(h, at);
      const body = h.slice((at + 32) * 2, (at + 32 + len) * 2);
      if (body.length !== len * 2) throw new RangeError('ABI bytes run past the data');
      if (t.kind === 'bytes') return '0x' + body;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
      return dec.decode(bytes);
    }
    case 'array': {
      if (t.length === null) {
        const len = readOffset(h, at);
        return decodeSeq(Array(len).fill(t.inner), h, at + 32);
      }
      return decodeSeq(Array(t.length).fill(t.inner), h, at);
    }
    case 'tuple': {
      const vals = decodeSeq(t.components.map((c) => c.t), h, at);
      const out = {};
      t.components.forEach((c, i) => {
        out[c.name || String(i)] = vals[i];
      });
      return out;
    }
    default:
      throw new TypeError(`unsupported kind ${t.kind}`);
  }
}

function decodeSeq(types, h, start) {
  const out = [];
  let pos = start;
  for (const t of types) {
    if (dynamic(t)) out.push(decodeAt(t, h, start + readOffset(h, pos)));
    else out.push(decodeAt(t, h, pos));
    pos += headSize(t);
  }
  return out;
}

/** Decodes 0x hex ABI data for a list of ABI params; returns an array of values. */
export function decodeParams(params, data) {
  const h = hexBody(data, 'data');
  return decodeSeq(params.map(parse), h, 0);
}

// ------------------------------------------------------------------------------------------------------------------
// Functions and events
// ------------------------------------------------------------------------------------------------------------------

function resolve(contractOrFragment, name) {
  if (name === undefined) return contractOrFragment;
  return fn(contractOrFragment, name);
}

/**
 * Calldata for a function: encodeCall(fragment, args) or encodeCall('LBRouter', 'addLiquidity', args).
 * `args` is an array in input order, or an object keyed by input name.
 */
export function encodeCall(contractOrFragment, nameOrArgs, maybeArgs) {
  const f = typeof contractOrFragment === 'string' ? resolve(contractOrFragment, nameOrArgs) : contractOrFragment;
  const args = typeof contractOrFragment === 'string' ? maybeArgs ?? [] : nameOrArgs ?? [];
  const vals = Array.isArray(args) ? args : f.inputs.map((p) => {
    if (!(p.name in args)) throw new TypeError(`${f.name}: missing argument ${p.name}`);
    return args[p.name];
  });
  return f.selector + encodeParams(f.inputs, vals).slice(2);
}

/** Decodes a function's return data: one output -> that value; several -> an object keyed by output name. */
export function decodeResult(contractOrFragment, nameOrData, maybeData) {
  const f = typeof contractOrFragment === 'string' ? resolve(contractOrFragment, nameOrData) : contractOrFragment;
  const data = typeof contractOrFragment === 'string' ? maybeData : nameOrData;
  const vals = decodeParams(f.outputs, data);
  if (f.outputs.length === 1) return vals[0];
  const out = {};
  f.outputs.forEach((p, i) => {
    out[p.name || String(i)] = vals[i];
  });
  return out;
}

/** Decodes the arguments of calldata built for `fragment` (selector checked). */
export function decodeCall(fragment, calldata) {
  if (calldata.slice(0, 10).toLowerCase() !== fragment.selector) throw new TypeError(`selector is not ${fragment.name}`);
  return decodeParams(fragment.inputs, '0x' + calldata.slice(10));
}

/**
 * Decodes a log ({ topics, data }) for an event fragment from abi.js. Indexed dynamic values (string, bytes, arrays,
 * tuples) are only stored as hashes in topics, so they come back as the 32-byte topic.
 */
export function decodeLog(event, log) {
  const topics = log.topics.slice();
  if (!event.anonymous) {
    if ((topics[0] || '').toLowerCase() !== event.topic) throw new TypeError(`log is not ${event.name}`);
    topics.shift();
  }
  const plain = event.inputs.filter((p) => !p.indexed);
  const vals = decodeParams(plain, log.data || '0x');
  const out = {};
  let ti = 0;
  let di = 0;
  event.inputs.forEach((p, i) => {
    const key = p.name || String(i);
    if (p.indexed) {
      const topic = topics[ti++];
      const t = parse(p);
      out[key] = dynamic(t) || t.kind === 'tuple' || t.kind === 'array' ? topic : decodeAt(t, topic.slice(2).toLowerCase(), 0);
    } else {
      out[key] = vals[di++];
    }
  });
  return out;
}

/** A read helper over any EIP-1193 style `request({ method, params })` (a wallet provider or a fetch wrapper). */
export async function readContract(request, { address, contract, name, fragment, args = [], blockTag = 'latest' }) {
  const f = fragment || fn(contract, name);
  const data = await request({ method: 'eth_call', params: [{ to: address, data: encodeCall(f, args) }, blockTag] });
  return decodeResult(f, data);
}

// ------------------------------------------------------------------------------------------------------------------
// Builders for the router
// ------------------------------------------------------------------------------------------------------------------

export const VERSION_V2_2 = 3; // ILBRouter.Version.V2_2: every Polynium pair

function minOut(amount, slippageBps) {
  return (BigInt(amount) * BigInt(10000 - slippageBps)) / 10000n;
}

/**
 * The LBRouter.LiquidityParameters tuple for addLiquidity / addLiquidityNATIVE from a strategy.js distribution.
 * @param {object} o
 * @param {string} o.tokenX  @param {string} o.tokenY  @param {number} o.binStep
 * @param {bigint|number|string} o.amountX  @param {bigint|number|string} o.amountY  raw token units
 * @param {object} o.distribution  buildDistribution() output (its activeId becomes activeIdDesired)
 * @param {string} o.to  receives the PLYB shares; @param {string} [o.refundTo] gets unused tokens (default `to`)
 * @param {number} o.deadline  unix seconds
 * @param {number} [o.idSlippage]  bins the active id may move before the deposit reverts (default 5)
 * @param {number} [o.slippageBps]  minimum added amounts as a share of the amounts (default 50 = 0.5%)
 */
export function liquidityParameters(o) {
  const slip = o.slippageBps ?? 50;
  const d = o.distribution;
  return {
    tokenX: o.tokenX,
    tokenY: o.tokenY,
    binStep: BigInt(o.binStep),
    amountX: BigInt(o.amountX),
    amountY: BigInt(o.amountY),
    amountXMin: minOut(o.amountX, slip),
    amountYMin: minOut(o.amountY, slip),
    activeIdDesired: BigInt(d.activeId),
    idSlippage: BigInt(o.idSlippage ?? 5),
    deltaIds: d.deltaIds.map(BigInt),
    distributionX: d.distributionX,
    distributionY: d.distributionY,
    to: o.to,
    refundTo: o.refundTo ?? o.to,
    deadline: BigInt(o.deadline),
  };
}

/** The LBRouter.Path tuple: tokens in swap order and the bin step of each hop. */
export function swapPath(tokens, binSteps) {
  if (binSteps.length !== tokens.length - 1) throw new TypeError('need one bin step per hop');
  return { pairBinSteps: binSteps.map(BigInt), versions: binSteps.map(() => VERSION_V2_2), tokenPath: tokens };
}

/** Minimum output for a quoted amount and a slippage in basis points. */
export function withSlippage(amount, slippageBps) {
  return minOut(amount, slippageBps);
}

/** Maximum input for a quoted amount and a slippage in basis points (rounded up). */
export function withSlippageUp(amount, slippageBps) {
  return (BigInt(amount) * BigInt(10000 + slippageBps) + 9999n) / 10000n;
}

// ------------------------------------------------------------------------------------------------------------------
// Builders for a withdrawal (all of a position, or part of it)
// ------------------------------------------------------------------------------------------------------------------

export const WITHDRAW_SIDES = Object.freeze(['both', 'x', 'y']);

/**
 * Which of the owner's bins a withdrawal takes and how many shares of each, with what LBPair.burn will pay out.
 * Bins above the active bin hold token X only and bins below it token Y only, so side 'x' keeps the bins above the
 * active bin and side 'y' the bins below it ('both' keeps every bin in the range, the active bin included).
 * Each kept bin burns floor(balance * percent / 100) shares (all of them at 100%) and pays
 * floor(shares * reserve / totalSupply) of each token, as LBPair.burn computes it. A bin whose share count or payout
 * would round to zero is left out and listed in `skipped` (the pair reverts with LBPair__ZeroAmount or
 * LBPair__ZeroAmountsOut otherwise).
 * @param {object} o
 * @param {object[]} o.bins  the owner's bins: { id, balance, reserveX, reserveY, totalSupply } (PolyniumLens.getUserBins)
 * @param {number} o.activeId  the pair's active bin, read just before
 * @param {number} [o.minId]  @param {number} [o.maxId]  inclusive range to take from (default: every bin)
 * @param {'both'|'x'|'y'} [o.side]  default 'both'
 * @param {number} [o.percent]  whole percent of each kept bin's shares, 1 to 100 (default 100)
 * @returns {{ ids: number[], amounts: bigint[], expectedX: bigint, expectedY: bigint,
 *   bins: { id: number, amount: bigint, amountX: bigint, amountY: bigint }[], skipped: number[] }}  ids ascending
 */
export function withdrawSelection(o) {
  const percent = o.percent ?? 100;
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new RangeError(`percent must be a whole number from 1 to 100, got ${percent}`);
  const side = o.side ?? 'both';
  if (!WITHDRAW_SIDES.includes(side)) throw new RangeError(`side must be ${WITHDRAW_SIDES.join(', ')}, got ${side}`);
  const activeId = Number(o.activeId);
  if (!Number.isInteger(activeId)) throw new TypeError(`activeId must be an integer, got ${o.activeId}`);
  const lo = o.minId ?? -Infinity;
  const hi = o.maxId ?? Infinity;
  const k = BigInt(percent);
  const seen = new Set();
  const out = { ids: [], amounts: [], expectedX: 0n, expectedY: 0n, bins: [], skipped: [] };
  const list = (o.bins || []).map((b) => ({ ...b, id: Number(b.id) })).sort((a, b) => a.id - b.id);
  for (const b of list) {
    if (seen.has(b.id)) throw new RangeError(`bin ${b.id} is listed twice`);
    seen.add(b.id);
    const balance = BigInt(b.balance ?? 0);
    if (balance <= 0n || b.id < lo || b.id > hi) continue;
    if (side === 'x' && b.id <= activeId) continue;
    if (side === 'y' && b.id >= activeId) continue;
    const supply = BigInt(b.totalSupply);
    const amount = percent === 100 ? balance : (balance * k) / 100n;
    const amountX = amount > 0n && supply > 0n ? (amount * BigInt(b.reserveX)) / supply : 0n;
    const amountY = amount > 0n && supply > 0n ? (amount * BigInt(b.reserveY)) / supply : 0n;
    if (amount === 0n || (amountX === 0n && amountY === 0n)) { out.skipped.push(b.id); continue; }
    out.ids.push(b.id);
    out.amounts.push(amount);
    out.bins.push({ id: b.id, amount, amountX, amountY });
    out.expectedX += amountX;
    out.expectedY += amountY;
  }
  return out;
}

/**
 * The router call that withdraws a selection: LBRouter.removeLiquidity, or removeLiquidityNATIVE when one side is the
 * router's wrapped native token (that side then comes back as the native coin). The minimums are the expected amounts
 * less the slippage; the router reverts if less comes back.
 * @param {object} o
 * @param {string} o.tokenX  @param {string} o.tokenY  @param {number} o.binStep
 * @param {string} [o.wnative]  the router's wrapped native token
 * @param {number[]} o.ids  @param {(bigint|string|number)[]} o.amounts  @param {bigint} o.expectedX  @param {bigint} o.expectedY
 *   (withdrawSelection output)
 * @param {number} o.slippageBps  @param {string} o.to  @param {number} o.deadline  unix seconds
 * @returns {{ name: 'removeLiquidity'|'removeLiquidityNATIVE', args: any[], data: string, minX: bigint, minY: bigint }}
 */
export function removeLiquidityCall(o) {
  if (!o.ids?.length) throw new RangeError('nothing to withdraw: no bins selected');
  if (o.ids.length !== o.amounts.length) throw new RangeError('ids and amounts differ in length');
  const minX = minOut(o.expectedX, o.slippageBps);
  const minY = minOut(o.expectedY, o.slippageBps);
  const ids = o.ids.map(BigInt);
  const amounts = o.amounts.map(BigInt);
  const w = String(o.wnative || '').toLowerCase();
  const nativeX = !!w && String(o.tokenX).toLowerCase() === w;
  const nativeY = !!w && String(o.tokenY).toLowerCase() === w;
  let name, args;
  if (nativeX || nativeY) {
    name = 'removeLiquidityNATIVE';
    args = [nativeX ? o.tokenY : o.tokenX, Number(o.binStep), nativeX ? minY : minX, nativeX ? minX : minY, ids, amounts, o.to, BigInt(o.deadline)];
  } else {
    name = 'removeLiquidity';
    args = [o.tokenX, o.tokenY, Number(o.binStep), minX, minY, ids, amounts, o.to, BigInt(o.deadline)];
  }
  return { name, args, data: encodeCall('LBRouter', name, args), minX, minY };
}

export { ABI, fn };

# Properties for Aristotle

These are the requirements we will ask Aristotle (Harmonic's formal verification AI) to prove about
the Rust reference crate [`polynium-math`](polynium-math). Each one names the exact Rust function.
Each Rust function is a line-by-line port of the Solidity library function in `contracts/src/libraries`
that its doc comment names.

**Scope.** A proof covers the Rust reference implementation only. That implementation matches the
Solidity libraries bit for bit on 8,454 recorded vectors (`polynium-math/vectors/vectors.jsonl`), which
is evidence that the two agree, not a proof that they do. Nothing here is a proof of the deployed
contracts.

**Status values.** Planned (not submitted yet), Running, Proved, Refuted (with a counterexample),
Unresolved (no result either way). No run has started yet, so every property is Planned.

## Conventions

- `s` is a bin step, a `u16`. The pool presets use bin steps 1 to 200.
- `id` is a bin id, a `u32` that callers keep below 2^24 (Solidity `uint24`). `C = 2^23` is the id of
  the bin whose price is exactly 1.0.
- Prices are 128.128 fixed point in a `U256`, so `2^128` means 1.0.
- `R(s)` is the set of ids with `|id - C| <= floor(800_000 / s)`, the "valid range" for bin step `s`.
- `R'(s)` is the narrower set of ids with `|id - C| <= floor(780_000 / s)`.
- `MAX_FEE = 10^17`, which is 10% in 1e18 units. `MAX_PROTOCOL_SHARE = 2_500`, which is 25% of the fee.
- **Never panics** means the function returns `Ok` or `Err(Error::...)` and never hits a Rust panic.
  Overflow checks are on in every profile (`Cargo.toml`), so an unintended integer overflow counts as a
  panic.
- Results are compared as exact integers. There is no tolerance unless a property states one.

## Properties

| ID | Property | Function(s) | Statement | Evidence today | Status |
|----|----------|-------------|-----------|----------------|--------|
| P1 | Base is exact | `price::get_base` | For every `s: u16`, `get_base(s) = 2^128 + floor(s * 2^128 / 10_000)`. For `s` in 1..=200, `2^128 < get_base(s) < 2^129`. Never panics. | All 65,536 inputs checked (`tests/properties.rs`) | Proved (run 2) |
| P2 | Exponent is exact | `price::get_exponent` | For every `id < 2^24`, `get_exponent(id) = id - 2^23`. Never panics. | Sampled | Proved (run 2) |
| P3 | Price defined on the valid range | `price::get_price_from_id` (via `u128x128::pow`) | For `s` in 1..=200 and `id` in `R(s)`, `get_price_from_id(id, s)` returns `Ok(p)` with `p > 0`. For every `id < 2^24` and every `s`, it never panics: it returns `Ok` or `Err(PowUnderflow)`. | All 9,404,874 (s, id) pairs evaluated (`examples/scan.rs`) | Proved (run 2) |
| P4 | Price rises with the bin id | `price::get_price_from_id` | For `s` in 1..=200 and `id`, `id + 1` both in `R'(s)`, `get_price_from_id(id + 1, s) > get_price_from_id(id, s)`. | All pairs evaluated. Outside `R'(1)`, at `|id - C| >= 795,236`, neighbouring bins can share a price. | Proved (run 2) |
| P5 | Center bin is price 1 | `price::get_price_from_id` | For every `s: u16`, `get_price_from_id(2^23, s) = Ok(2^128)`. | All 65,536 inputs checked | Proved (run 2) |
| P6 | Price to id round trip | `price::get_id_from_price` | For `s` in 1..=200 and `id` in `R'(s)`, `get_id_from_price(get_price_from_id(id, s)?, s) = Ok(id)`. | All pairs evaluated. Outside `R'(s)`, for `s` from 1 to 3, the round trip can return `id - 1`. | Proved (run 2) |
| P7 | log2 and pow fail only as documented | `u128x128::log2`, `u128x128::pow` | `log2(x)` returns `Err(LogUnderflow)` if and only if `x = 0`. For every other `x` it returns `Ok`. `pow(x, y)` returns `Ok` or `Err(PowUnderflow)`, and `Err` whenever `abs(y) >= 2^20`. Neither function panics. | Sampled, plus 575 vectors | Proved (run 2) |
| P8 | Full-precision division is exact | `u256x256::mul_div_round_down`, `mul_div_round_up`, `mul_shift_round_down`, `mul_shift_round_up`, `shift_div_round_down`, `shift_div_round_up` | `mul_div_round_down(x, y, d) = floor(x * y / d)`. It returns `Err` if and only if `d = 0` or the result is `>= 2^256`: `MulDivOverflow` when the high half of `x * y` is non-zero, otherwise `Panic(0x12)`. The `round_up` variants return the round-down result plus 1 exactly when the remainder is non-zero, or `Err(PanicOverflow)` if that sum overflows. The shift variants compute `floor(x * y / 2^offset)` and `floor(x * 2^offset / d)` under the same rules, except that `mul_shift_*` returns `Err(MulShiftOverflow)` when the result is `>= 2^256`. None of them panics. | 725 vectors | Planned |
| P9 | Fee cap enforced | `fee::get_fee_amount_from`, `fee::get_fee_amount`, `fee::get_composition_fee` | Each returns `Err(FeeTooLarge)` if and only if `total_fee > MAX_FEE`. Otherwise it returns `Ok`, and the value equals the exact formula in P10, P11 or P12 with no `u128` truncation. Never panics. | 480 vectors, plus sampled checks | Proved (run 1) |
| P10 | Fee never exceeds 10% (rounded up) | `fee::get_fee_amount_from` | For every `a: u128` and `f <= MAX_FEE`, `get_fee_amount_from(a, f) = ceil(a * f / 10^18)`, and that value is at most `ceil(a / 10)`, which is at most `a`. | Sampled | Proved (run 1) |
| P11 | Fee on top is exact | `fee::get_fee_amount` | For every `a: u128` and `f <= MAX_FEE`, `get_fee_amount(a, f) = ceil(a * f / (10^18 - f))`, and the result fits in a `u128`. | Sampled | Proved (run 1) |
| P12 | Composition fee bound | `fee::get_composition_fee` | For every `a: u128` and `f <= MAX_FEE`, `get_composition_fee(a, f) = floor(a * f * (f + 10^18) / 10^36)`, and that value is at most `floor(11 * a / 100)`. | Sampled | Proved (run 1) |
| P13 | Protocol fee below the fee | `fee::get_protocol_fee_amount` | Returns `Err(ProtocolShareTooLarge)` if and only if `share > 2_500`. Otherwise it returns `floor(fee * share / 10_000)`, which is at most `floor(fee / 4)`, which is at most `fee`. Never panics. | 160 vectors, plus sampled checks | Proved (run 1) |
| P14 | Swap step stays inside the bin | `bin::get_amounts` (with `params::get_total_fee`) | Preconditions: `s` in 1..=200, `active_id` in `R(s)`, and `get_total_fee(parameters, s) <= MAX_FEE`. When `get_amounts` returns `Ok`: the amount out is at most the bin's reserve of the output token; the fee is at most the amount in; the amount in is at most the amount left on the input side; only the input token appears in `amounts_in_with_fees` and `total_fees`; and only the output token appears in `amounts_out_of_bin`. Never panics. | 700 vectors | Planned |
| P15 | Liquidity and withdrawals are bounded | `bin::get_liquidity`, `bin::get_amount_out_of_bin` | `get_liquidity(x, y, p)` returns `p * x + y * 2^128` when `x, y < 2^128` and that value is below 2^256, and `Err(LiquidityOverflow)` otherwise. For `amount_to_burn <= total_supply` and `total_supply > 0`, each half of `get_amount_out_of_bin(r, amount_to_burn, total_supply)` is at most the matching reserve in `r`. Never panics. | 360 vectors | Planned |

## Not yet covered

- `BinHelper.getSharesAndEffectiveAmountsIn` and `getCompositionFees`, which add liquidity, are not
  ported yet. Porting them needs `Uint256x256Math.sqrt`.
- The oracle, the volatility accumulator updates in `PairParameterHelper`, `TreeMath`, and every
  stateful contract (`LBPair`, `LBRouter`, `LBFactory`) are out of scope. These properties cover
  pure math only.
- `get_price_from_id` returns a correctly rounded `(1 + s/10_000)^(id - 2^23)` only approximately. P3 to
  P6 state what the integer code guarantees and make no claim about closeness to the real-number
  power.

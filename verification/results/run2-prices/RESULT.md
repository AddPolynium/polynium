# Run 2: prices (P1 to P7)

Aristotle (Harmonic), same project as run 1, 13 Dec 2026 UTC, 06:54 to 08:29. Result: all seven proved, no counterexamples; a full rebuild of the project, run 1's fee proofs included, passes.

| Row | Function(s) | Status |
|---|---|---|
| P1 | `price::get_base` | Proved |
| P2 | `price::get_exponent` | Proved |
| P3 | `price::get_price_from_id` (via `pow`) | Proved |
| P4 | `price::get_price_from_id` | Proved |
| P5 | `price::get_price_from_id` | Proved |
| P6 | `price::get_price_from_id`, `price::get_id_from_price` | Proved |
| P7 | `u128x128::log2`, `u128x128::pow` | Proved |
| P1.returns to P7.returns | same functions | Proved, with the stack-memory assumption |

What each one says (formal statements in `Spec/Price.lean`):

- "Never panics" means no panic of any kind, overflow-check panics included. Each row gives the result whenever the call returns; that it returns is its `.returns` row.
- P1: for every `s: u16`, `get_base(s) = 2^128 + floor(s * 2^128 / 10000)`, which fits in a U256; for `s` in 1..=200 it lies strictly between `2^128` and `2^129`.
- P2: for every `id < 2^24`, `get_exponent(id) = id - 2^23`.
- P3: for every `id < 2^24` and every `s: u16` the result is `Ok(p)` or `Err(PowUnderflow)`; for `s` in 1..=200 and `id` in `R(s)` it is `Ok(p)` with `p > 0`.
- P4: for `s` in 1..=200 with `id` and `id + 1` both in `R'(s)` (`|id - 2^23| <= 780,000 / s`), both calls return `Ok` and the price of `id + 1` is strictly greater.
- P5: for every `s: u16`, `get_price_from_id(2^23, s) = Ok(2^128)`, price 1.0.
- P6: for `s` in 1..=200 and `id` in `R'(s)`, `get_price_from_id(id, s)` returns `Ok(p)` and `get_id_from_price(p, s)` returns `Ok(id)`.
- P7: `log2(x)` returns `Err(LogUnderflow)` exactly when `x = 0`, `Ok` otherwise; `pow(x, y)` returns `Ok` or `Err(PowUnderflow)`, and always `Err(PowUnderflow)` once `|y| >= 2^20`.

## Assumptions

- A formal model of the Rust code and of the core-library behaviour it relies on, which is trusted.
- Build: 64-bit x86-64, release profile, overflow checks on, no features.
- Bin ids are below `2^24` wherever a property takes an `id`.
- `.returns` rows only: stack allocation does not run out of memory; the call is made from a single-threaded process.

The functions these reach in `u256.rs`, `i256.rs`, `bitmath.rs`, `safecast.rs` and `constants.rs` are verified from their source, not assumed.

## Not covered yet

Run 3 (P8, P14, P15): `u256x256.rs` (full-precision division), `bin.rs` (swap amounts, liquidity), and `params.rs`. Also out of scope: the deployed Solidity itself. The Rust reference matches it on 8,454 recorded vectors; that match is tested, not proved.

## Files

`Spec/Price.lean` (P1 to P7 contracts), `Spec/Rust.lean` (function handles, regenerated for this run), `Spec/BUILD.md` (how to compile the specification on its own; it does not re-run the proofs). Aristotle keeps the proofs.

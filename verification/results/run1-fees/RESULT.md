# Run 1: fees (P9 to P13)

Aristotle (Harmonic), project "polynium-math fees (P9-P13)", 13 Dec 2026 UTC, 03:32 to 05:56.

| Row | Status | What is proved |
|---|---|---|
| P9 | Proved | For any `u128` amount and `total_fee`, `get_fee_amount_from`, `get_fee_amount` and `get_composition_fee` never panic (no overflow panic, no index panic, no unwinding). When a call returns, it gives `Err(FeeTooLarge)` exactly when `total_fee > MAX_FEE` (10^17); otherwise `Ok(v)`, where `v` is the exact P10, P11 or P12 formula over unbounded integers and fits in a `u128`. |
| P10 | Proved | For `f <= MAX_FEE`, `get_fee_amount_from(a, f)` never panics and returns `Ok(v)` with `v = ceil(a*f / 10^18)`, and `v <= ceil(a/10) <= a`. |
| P11 | Proved | For `f <= MAX_FEE`, `get_fee_amount(a, f)` never panics and returns `Ok(v)` with `v = ceil(a*f / (10^18 - f))`, and `v < 2^128`. |
| P12 | Proved | For `f <= MAX_FEE`, `get_composition_fee(a, f)` never panics and returns `Ok(v)` with `v = floor(a*f*(f + 10^18) / 10^36)`, and `v <= floor(11a/100)`. |
| P13 | Proved | For any `u128` inputs, `get_protocol_fee_amount(fee, share)` never panics; it returns `Err(ProtocolShareTooLarge)` exactly when `share > 2500`, otherwise `Ok(v)` with `v = floor(fee*share / 10000) <= floor(fee/4) <= fee`. |
| P9.returns to P13.returns | Proved, with one extra assumption | Every call returns. Proved after the owner accepted the assumption that stack allocation does not run out of memory (call made from a single-threaded process), on 13 Dec 2026 during run 2. |

Every proof covers all `u128` inputs and is checked against the code as built in release mode, overflow checks on, no features.

## Boundary

- Verified from their code: the four fee functions plus `verify_fee` and `verify_protocol_share` in `fee.rs`; every `u256.rs` function they reach (`from_u128`, `low_u128`, `overflowing_add`, `overflowing_sub`, `wrapping_add`, `wrapping_sub`, `full_mul`, `wrapping_mul`, `shl`, `is_zero`, `bit`, `with_bit`, `cmp_const`, `ge`, `div_rem_wide`, `div_rem`, `evm_div`); the constants they use.
- Assumed: a formal model of the Rust code and the core-library operations it uses, matched to the build settings; a single-threaded call; the usual x86-64 environment.
- Not covered by this run: price, bins, params, `u128x128` and the rest of the crate (runs 2 and 3), and the deployed Solidity itself. The Rust reference matches the Solidity on 8,454 recorded vectors; that match is tested, not proved.

## Files

- `Spec/Fee.lean`: the formal statements `Spec.P9_fee_cap`, `Spec.P10_fee_amount_from`, `Spec.P11_fee_amount`, `Spec.P12_composition_fee`, `Spec.P13_protocol_fee` and the formulas they use. Aristotle keeps the proofs; this file is the specification they prove.
- `Spec/BUILD.md`: how to compile the specification on its own (this does not re-run the proofs).

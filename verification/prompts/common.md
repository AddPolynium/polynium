Context for every run (keep it with the run-specific part):

Polynium is a concentrated-liquidity DEX on Robinhood Chain. Its contracts are a Solidity fork of
Liquidity Book v2.2 (lfj-gg/joe-v2 at 067c6cc). You verify Rust, not Solidity, so this project uploads
`polynium-math`: a dependency-free Rust reference crate. It is a line-by-line port of the pure bin math
in those Solidity libraries, with the same integer widths, the same rounding direction and the same
revert conditions, which it returns as `Err(Error::...)` values. The Rust matches the Solidity bit for
bit on 8,454 recorded differential vectors. That is evidence, not proof, and we state it that way in
public. Our public claim will be exactly this: the proofs cover the Rust reference implementation, which
matches the Solidity on the recorded vectors; they are not a proof of the deployed contracts.

Target: crate `polynium-math` in this upload (workspace root `Cargo.toml`, member `polynium-math/`).
Build: release profile, `overflow-checks = true` (set in the workspace `Cargo.toml`), no features, no
dependencies (core only, `#![no_std]` outside tests).
Reference only, not to be verified: `PROPERTIES.md` (the requirements, read it first), `README.md`,
`polynium-math/tests/`, `polynium-math/examples/`, `polynium-math/vectors/`.
Preconditions callers guarantee: bin ids passed as `u32` are below 2^24 (Solidity `uint24`). Nothing
else is assumed unless a property states it.
"Never panics" in PROPERTIES.md means returns `Ok` or `Err(..)` for every input in the stated domain,
including no arithmetic overflow panic (overflow checks are on).
Keep the property ids (P1, P2, ...) as the names of your properties so we can publish them one to one.
If a statement is ambiguous, ask; do not pick a reading silently.

Return: for each property, its status (proved, refuted, unresolved). For a refuted property, give a
concrete counterexample input that we can replay in `tests/` and against the Solidity. Also list every
assumption each result rests on, and every public function in the crate that no property reaches.

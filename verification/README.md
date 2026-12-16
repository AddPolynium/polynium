# Formal verification (in progress)

Polynium's swap math will be formally verified with **Aristotle**, the formal verification AI from
Harmonic ([@HarmonicMath](https://x.com/HarmonicMath)). This folder holds everything a run needs, and
results will be published here.

Aristotle verifies C, Rust and Verilog. It does not verify Solidity, and Polynium's contracts are a
Solidity fork of Liquidity Book v2.2. So the integration works like this:

1. **Rust reference.** [`polynium-math`](polynium-math) is a line-by-line Rust port of the pure bin math
   in `contracts/src/libraries`:
   - `PriceHelper`: `getBase`, `getExponent`, `getPriceFromId`, `getIdFromPrice`
   - `Uint128x128Math`: `log2`, `pow`
   - `Uint256x256Math`: `mulDiv*`, `mulShift*`, `shiftDiv*`
   - `FeeHelper`: all four fee functions and the `MAX_FEE` and protocol-share checks
   - `PairParameterHelper.getTotalFee`
   - `BinHelper`: `getLiquidity`, `getAmountOutOfBin`, `getAmounts`

   The port keeps the same integer widths, rounding direction and revert conditions. The crate has no
   dependencies (its own `U256`/`I256`), is `no_std`, uses no `unsafe`, and runs with overflow checks
   on in every profile.
2. **Differential vectors.** [`contracts/script/verification/Vectors.s.sol`](../contracts/script/verification/Vectors.s.sol)
   calls the real Solidity libraries and records each call's inputs and output, or its revert, as one
   line of [`polynium-math/vectors/vectors.jsonl`](polynium-math/vectors/vectors.jsonl). It records
   8,454 vectors. They cover all bin steps 1-200, the edges of each valid id range, out-of-range ids,
   and every revert path the vectors reach. The Rust must reproduce each line bit for bit, including
   which error a reverting call raises. Today it does: 8,454 of 8,454.
3. **Proofs.** Aristotle proves the properties in [`PROPERTIES.md`](PROPERTIES.md) about the Rust crate.

**Scope, plainly.** A proof covers the Rust reference implementation, which matches the Solidity on
8,454 recorded vectors. The vectors show the two agree on those inputs; they do not prove the two agree
on every input. This is not a proof of the deployed contracts. Two Aristotle runs are in (see Results below):
12 of the 15 properties are proved, and P8, P14 and P15 are *Planned*.

## Run the vector check

```sh
# 1. (optional) regenerate the vectors from the Solidity libraries. The inputs are deterministic,
#    so the file comes out byte-identical.
cd contracts
forge script script/verification/Vectors.s.sol --tc Vectors

# 2. check the Rust reference against them, and run the sampled property tests
cd ../verification
cargo test --release
```

`cargo test` prints one line per function, for example `getPriceFromId 3225/3225`, and fails on any
mismatch.

To evaluate P3, P4 and P6 on every bin step from 1 to 200 and every id in range (9,404,874 pairs,
about a minute):

```sh
cargo run --release --example scan -- $(seq 1 200)
```

This exhaustive evaluation is evidence about the Rust code. It is not a formal proof.

## How a run will be started

Runs use Aristotle credits and are started by the Polynium team. Each run uploads this `verification/`
folder: the workspace `Cargo.toml` and `Cargo.lock`, the crate, and `PROPERTIES.md`. The prompt is
[`prompts/common.md`](prompts/common.md) followed by one run file. Start with the small run, check the
results and the credits it used, then go on:

```sh
cd verification
P="$(cat prompts/common.md prompts/run1-fees.md)"   # then run2-price.md, then run3-bins.md
uvx --from "aristotlelib>=3" aristotle submit "$P" --project-dir . --json
```

Through the Aristotle MCP server, the same inputs are a `create_upload` of this folder followed by
`start_run` with that prompt. Later runs use `continue_run` on the same project, so they build on
earlier proofs.

## Results

| Run | Date (UTC) | Properties | Result | Link |
|-----|------------|------------|--------|------|
| 1 | 13 Dec 2026, 03:32 to 05:56 | P9 to P13 (fees) | 5 of 5 proved | [results/run1-fees/RESULT.md](results/run1-fees/RESULT.md) |
| 2 | 13 Dec 2026, 06:54 to 08:29 | P1 to P7 (prices) | 7 of 7 proved | [results/run2-prices/RESULT.md](results/run2-prices/RESULT.md) |

Each run's statuses go into [`PROPERTIES.md`](PROPERTIES.md) with the run link. Each result is
reported with the assumptions and the verification boundary from that run's summary.

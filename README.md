<p align="center">
  <img src="assets/banner.png" alt="Polynium: The DLMM for Robinhood Chain" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f54b00" alt="License: MIT"></a>
  <a href="https://docs.soliditylang.org/en/v0.8.20/"><img src="https://img.shields.io/badge/Solidity-0.8.20-363636" alt="Solidity 0.8.20"></a>
  <a href="https://getfoundry.sh"><img src="https://img.shields.io/badge/built%20with-Foundry-ffb06b" alt="Built with Foundry"></a>
  <a href="https://robinhoodchain.blockscout.com"><img src="https://img.shields.io/badge/chain-Robinhood%20Chain%204663-e5322d" alt="Chain: Robinhood Chain 4663"></a>
  <a href="https://repo.sourcify.dev/4663/0x54cF40D38301B898A9F810FF56695F2f41f5A79a"><img src="https://img.shields.io/badge/Sourcify-exact%20match-2ea44f" alt="Sourcify: exact match"></a>
</p>

# Polynium

Polynium is a dynamic liquidity market maker (DLMM) on Robinhood Chain. Every pool splits its price range into bins,
liquidity providers choose where their liquidity sits, and swaps pay a fee that rises with volatility.

The contracts are a fork of LFJ's [Liquidity Book v2.2](https://github.com/lfj-gg/joe-v2) (MIT), with a small set of
changes listed below, plus a read-only lens. This repo holds the contracts, a small JavaScript SDK for the bin math and
the calls, the reference agent for Agentic DLMM, the formal verification work and the docs. The app, the bot and the infrastructure are not part of it.

- App: [polynium.app](https://polynium.app)
- Docs: [polynium.app/docs](https://polynium.app/docs) (markdown copy in [docs/](docs/))
- Agentic DLMM: [polynium.app/agentic](https://polynium.app/agentic) (reference agent in [agent/](agent/))
- PnL cards: [polynium.app/pnl](https://polynium.app/pnl) (how the numbers are read: [docs/pnl-cards.md](docs/pnl-cards.md))
- Forum: [polynium.app/forum](https://polynium.app/forum)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Telegram bot: [t.me/polynium_bot](https://t.me/polynium_bot)
- X: [x.com/AddPolynium](https://x.com/AddPolynium)

## Contents

- [What is Polynium](#what-is-polynium)
- [How a DLMM works](#how-a-dlmm-works)
- [Liquidity shapes](#liquidity-shapes)
- [Dynamic fees](#dynamic-fees)
- [What changed from Liquidity Book v2.2](#what-changed-from-liquidity-book-v22)
- [Deployments](#deployments)
- [Repo layout](#repo-layout)
- [Build and test](#build-and-test)
- [SDK quick start](#sdk-quick-start)
- [Agentic DLMM reference agent](#agentic-dlmm-reference-agent)
- [Formal verification with Aristotle](#formal-verification-with-aristotle)
- [Security and status](#security-and-status)
- [Not in this repo](#not-in-this-repo)
- [Links](#links)
- [License](#license)

## What is Polynium

Polynium brings concentrated, bin-based liquidity to Robinhood Chain (chain id 4663, an Arbitrum Orbit chain with ETH
as gas). Anyone can open a pool for a Robinhood Chain token against USDG (Global Dollar) or ETH (held as WETH), at one of
twelve bin steps, and anyone can add liquidity to it in the shape they choose.

- **Zero slippage inside a bin.** Each bin trades at one fixed price.
- **Liquidity where you want it.** Spot, Curve or Bid-Ask across the range you pick.
- **Fees that follow volatility.** A base fee plus a variable fee that grows when the price moves fast.
- **Open.** Pool creation is permissionless on every bin step; the contracts are verified on Sourcify.

## How a DLMM works

![Bins ladder: Y-only bins below the active bin, X-only bins above, a swap walking bins](assets/dlmm-bins.svg)

A pool holds a base token **X** and a quote token **Y**. Its prices are a ladder of bins, each one bin step above the
last (bin step 10 = 0.10% per bin). The raw price of bin `id` is `(1 + binStep / 10,000) ^ (id - 2^23)`, adjusted
for the tokens' decimals.

- Exactly one bin is **active**. It holds both tokens and sets the pool's price.
- Bins below it hold only Y; bins above it hold only X.
- A swap trades at the active bin's price until that bin runs out of the token being bought, then moves to the next bin.
  A trade that fits in one bin has no slippage; a larger one walks as many bins as it needs.

More in [docs/bins-and-prices.md](docs/bins-and-prices.md).

## Liquidity shapes

When you add liquidity you pick a range of bins around the price and a shape. Y goes into the bins below the price, X
into the bins above, and both into the active bin, all in one transaction.

| Shape | Spread | Suits |
| --- | --- | --- |
| Spot | The same in every bin | Most pairs, a steady share of fees wherever the price goes |
| Curve | Most near the price, tapering to the edges | Calm or pegged pairs, the most fees while the price stays close |
| Bid-Ask | Most at the edges, least at the price | Volatile pairs, catching large moves in either direction |

The SDK's `buildDistribution` turns a shape and a range into the router's `deltaIds`, `distributionX` and
`distributionY`. More in [docs/liquidity-shapes.md](docs/liquidity-shapes.md).

## Dynamic fees

Every swap pays a **base fee** plus a **variable fee** (Liquidity Book's fee model, unchanged):

- Base fee = `baseFactor * binStep * 1e10` (1e18 = 100%). At bin step 10 with base factor 10,000 that is 0.10%.
- Variable fee = `(volatilityAccumulator * binStep)^2 * variableFeeControl / 100`. It grows when swaps cross many bins
  in a short time and decays back to zero as the market calms.
- **95%** of each fee goes to the liquidity in the bins the swap crosses; **5%** goes to the protocol (protocol share
  500 basis points on every preset).
- A swap's total fee is capped at **10%** (`Constants.MAX_FEE = 0.1e18`). LB also caps the protocol share at 25%.

| Bin step | 1 | 2 | 5 | 10 | 15 | 20 | 25 | 50 | 80 | 100 | 125 | 200 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Base fee | 0.02% | 0.03% | 0.04% | 0.10% | 0.15% | 0.20% | 0.25% | 0.40% | 0.64% | 0.80% | 1.141% | 2.50% |
| Max fee | 0.04% | 0.155% | 0.31% | 0.59% | 0.977% | 1.18% | 1.398% | 1.963% | 2.306% | 2.488% | 2.956% | 4.50% |

Max fee is the base fee plus the variable fee at the preset's maximum volatility accumulator. The full preset table is
in [docs/fees.md](docs/fees.md#presets).

## What changed from Liquidity Book v2.2

Base: [lfj-gg/joe-v2](https://github.com/lfj-gg/joe-v2) at `067c6ccf5b8ff1526d03fa3e4c65ec45d01c1f73` (main, 8 commits
after tag v2.2.0). LBFactory, LBPair, LBRouter, LBQuoter, the libraries and the interfaces keep their LB names and code.

| Change | Where |
| --- | --- |
| LP token renamed: `name()` "Polynium DLMM Bins", `symbol()` "PLYB" (nothing else in LBToken changes) | `contracts/src/LBToken.sol` |
| New read-only, gas-bounded lens for pairs, bins and user positions | `contracts/src/PolyniumLens.sol` |
| 5% protocol share on every preset (LB uses 5% to 25%) | `contracts/script/PolyniumPresets.sol` |
| Every bin step open to anyone (LB opens only 10, 25, 50 and 100) | `contracts/script/PolyniumPresets.sol` |
| Bin steps 80 and 125 added, interpolated between LB's neighbouring presets | `contracts/script/PolyniumPresets.sol` |
| Legacy routing off: every V1, V2 and V2.1 argument of the router and quoter is `address(0)` | `contracts/script/PolyniumDeploy.sol` |
| Deploy script, preset table and post-deploy checks | `contracts/script/` |
| Tests: rename assertions, 5 lens tests; 3 LB tests that need an Avalanche archive node left out | `contracts/test/` |

Details in [contracts/README.md](contracts/README.md).

## Deployments

Robinhood Chain, chain id 4663. All five contracts are verified on Sourcify with an exact match.

| Contract | Address | Sourcify |
| --- | --- | --- |
| LBFactory | [`0x54cF40D38301B898A9F810FF56695F2f41f5A79a`](https://robinhoodchain.blockscout.com/address/0x54cF40D38301B898A9F810FF56695F2f41f5A79a) | [exact match](https://repo.sourcify.dev/4663/0x54cF40D38301B898A9F810FF56695F2f41f5A79a) |
| LBPair (implementation) | [`0x240d03F6EcD8d9283a3DC504e787C7eF5f0EcF74`](https://robinhoodchain.blockscout.com/address/0x240d03F6EcD8d9283a3DC504e787C7eF5f0EcF74) | [exact match](https://repo.sourcify.dev/4663/0x240d03F6EcD8d9283a3DC504e787C7eF5f0EcF74) |
| LBRouter | [`0xC451Ab41cfdFF232223DfAc5cd7Bcb5fb9A0EBA3`](https://robinhoodchain.blockscout.com/address/0xC451Ab41cfdFF232223DfAc5cd7Bcb5fb9A0EBA3) | [exact match](https://repo.sourcify.dev/4663/0xC451Ab41cfdFF232223DfAc5cd7Bcb5fb9A0EBA3) |
| LBQuoter | [`0xAd9B0cA83d0b0a5FC847C884CF14597785d08Fc3`](https://robinhoodchain.blockscout.com/address/0xAd9B0cA83d0b0a5FC847C884CF14597785d08Fc3) | [exact match](https://repo.sourcify.dev/4663/0xAd9B0cA83d0b0a5FC847C884CF14597785d08Fc3) |
| PolyniumLens | [`0xB39219b2426B0457f54267b4D07914863f4e3816`](https://robinhoodchain.blockscout.com/address/0xB39219b2426B0457f54267b4D07914863f4e3816) | [exact match](https://repo.sourcify.dev/4663/0xB39219b2426B0457f54267b4D07914863f4e3816) |

| Setting | Value |
| --- | --- |
| Quote assets | WETH `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73`, USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| Bin steps | 1, 2, 5, 10, 15, 20, 25, 50, 80, 100, 125, 200 (all open) |
| Protocol share | 500 basis points (5% of swap fees) |
| Flash loan fee | `5e12` (0.0005%) |
| Owner and fee recipient | `0x10876e8D4338f51d19aD2d7ffdd7d8210ab40255` |

Machine-readable record: [contracts/deployments/robinhood.json](contracts/deployments/robinhood.json).
Public RPC: `https://rpc.mainnet.chain.robinhood.com`. Multicall3: `0xcA11bde05977b3631167028862bE2a173976CA11`.

## Repo layout

```
.
├── assets/                 banner, logo, diagram
├── contracts/              Foundry project
│   ├── src/                Liquidity Book v2.2 (LBFactory, LBPair, LBRouter, LBQuoter, LBToken, libraries,
│   │                       interfaces) + PolyniumLens.sol
│   ├── test/               LB's unit tests + PolyniumLens.t.sol
│   ├── script/             Deploy.s.sol, PolyniumDeploy.sol, PolyniumPresets.sol,
│   │                       verification/Vectors.s.sol (differential vectors for the Rust reference)
│   ├── deployments/        robinhood.json (public addresses)
│   ├── lib/                git submodules: forge-std, openzeppelin-contracts(-upgradeable)
│   ├── foundry.toml
│   ├── remappings.txt
│   └── LICENSE-joe-v2      Liquidity Book's MIT license
├── sdk/                    @polynium/dlmm-sdk: bin math, shapes, ABI codec, call builders
│   ├── src/                math.js, strategy.js, calls.js, abi.js, index.js
│   ├── test/               node:test suites + price fixtures from the contracts
│   └── scripts/gen-abi.mjs regenerates src/abi.js from contracts/out
├── agent/                  Agentic DLMM reference agent: plans through Polynium's MCP server, checks each plan
│                           against your rules on your machine, sends nothing unless --send
├── docs/                   bins and prices, shapes, fees, positions, risks, PnL cards
├── verification/           formal verification with Aristotle: Rust reference of the bin math, vectors,
│                           PROPERTIES.md, run prompts
└── LICENSE
```

## Build and test

Requirements: [Foundry](https://getfoundry.sh) (forge 1.x) and Node.js 18 or newer.

```sh
git clone --recursive https://github.com/AddPolynium/polynium.git
cd polynium/contracts
forge build
forge test        # 319 tests in 32 suites
```

If you cloned without `--recursive`, run `git submodule update --init --recursive` first.

```sh
cd ../sdk
npm test          # 26 node:test tests, no dependencies to install
```

With `contracts/out` built, one SDK test also checks that `sdk/src/abi.js` matches the compiled contracts (it uses
`cast keccak` from Foundry). Regenerate it with `npm run abi`.

## SDK quick start

The SDK is plain ES modules with no dependencies. `readContract` takes any EIP-1193 style `request` function, so it
works with a wallet provider, a viem client or a bare `fetch` wrapper.

```js
import { createPublicClient, defineChain, http } from 'viem';
import { readContract, priceFromId, feeToPercent } from './sdk/src/index.js';

const robinhood = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } },
});
const client = createPublicClient({ chain: robinhood, transport: http() });
const request = (args) => client.request(args);

const LENS = '0xB39219b2426B0457f54267b4D07914863f4e3816';

const count = await readContract(request, { address: LENS, contract: 'PolyniumLens', name: 'getPairCount' });
const pairs = await readContract(request, { address: LENS, contract: 'PolyniumLens', name: 'getPairs', args: [0, 10] });

console.log(`${count} pools`);
for (const p of pairs) {
  const price = priceFromId(p.activeId, p.binStep, p.tokenX.decimals, p.tokenY.decimals);
  console.log(`${p.tokenX.symbol}/${p.tokenY.symbol} bin step ${p.binStep}: ${price} ${p.tokenY.symbol}, fee now ${feeToPercent(p.fees.totalFee)}%`);
}
```

Building a deposit:

```js
import { buildDistribution, liquidityParameters, encodeCall } from './sdk/src/index.js';

const dist = buildDistribution({ strategy: 'curve', activeId: p.activeId, binsLeft: 10, binsRight: 10, amountX, amountY });
const params = liquidityParameters({ tokenX, tokenY, binStep: p.binStep, amountX, amountY, distribution: dist, to: account, deadline });
const data = encodeCall('LBRouter', 'addLiquidity', [params]);   // send to the LBRouter after approving both tokens
```

See the JSDoc in [sdk/src/](sdk/src/) for every option.

## Agentic DLMM reference agent

[`agent/`](agent/) is a small Node.js program (Node 20 or later) that keeps your liquidity around the active bin,
inside rules you write first. Each pass it asks Polynium's MCP server for a plan (`hold`, `place` or `replace`),
checks that plan on your machine against the same rules, and prints the transactions it would send. It sends
nothing unless you pass `--send`. Your key is read from `PRIVATE_KEY`, used to sign on your machine and never sent
anywhere. The MCP server holds no keys and returns unsigned transactions.

```sh
cd agent
npm ci
npm test                          # the local checks, offline
cp rules.example.json rules.json  # then edit it
node polynium-agent.mjs --rules rules.json --owner 0xYourWallet --once   # a dry run: prints the plan, sends nothing
```

The full options are in [agent/README.md](agent/README.md). The service side is described at
[polynium.app/agentic](https://polynium.app/agentic) and [polynium.app/mcp](https://polynium.app/mcp).

## Formal verification with Aristotle

Polynium is integrating with **Aristotle**, the formal verification AI from Harmonic
([@HarmonicMath](https://x.com/HarmonicMath)). Aristotle verifies Rust, C and Verilog, not Solidity, so
[`verification/`](verification/) holds a dependency-free Rust reference of the pure bin math (prices, `log2`/`pow`,
full-precision division, fees and swap amounts) and the 15 properties Aristotle is asked to prove
([`verification/PROPERTIES.md`](verification/PROPERTIES.md)).

Two runs are in, both on 13 Dec 2026 (UTC):

| Run | Properties | Result |
|-----|------------|--------|
| [1: fees](verification/results/run1-fees/RESULT.md) | P9 to P13: fee cap, fee rounding, fee on top, composition fee, protocol share | 5 of 5 proved |
| [2: prices](verification/results/run2-prices/RESULT.md) | P1 to P7: base, exponent, price range, price order, center bin, round trip, `log2` and `pow` errors | 7 of 7 proved |

That is 12 of the 15 properties. P8 (full-precision division), P14 (a swap step stays inside its bin) and P15
(liquidity and withdrawal bounds) come next. Each run's assumptions are listed in its RESULT.md.

What the proofs cover: the Rust reference. It matches the Solidity libraries bit for bit on 8,454 differential
vectors recorded from the real contracts (`cargo test --release` in `verification/`). That match is tested, not
proved, so the proofs are not a proof of the deployed contracts. The results are also on
[polynium.app/verify](https://polynium.app/verify).

## Security and status

- **Status.** Polynium is live on Robinhood Chain. Interfaces outside the LB contracts (the lens, the SDK, the agent)
  may change.
- **Audits.** Liquidity Book's code has been audited for LFJ. Polynium's changes (the token rename, the preset
  configuration, PolyniumLens, the deploy scripts) have **not** been audited separately.
- **Admin.** The factory owner holds Liquidity Book's standard powers (fee parameters within LB's caps, presets, quote
  assets, the fee recipient, hiding a pair from routing). Nothing is added, and the owner has no access to LP funds.
  See [contracts/README.md](contracts/README.md#what-the-owner-can-do).
- **Risks for LPs.** Price moves convert your liquidity into the token that fell, positions out of range earn nothing,
  pools can be created at a wrong starting price, and stock tokens trade around market closes and gaps. See
  [docs/risks.md](docs/risks.md).
- Nothing here is financial advice. Use amounts you can afford to lose.

Found a problem in the contracts? Contact the team through [x.com/AddPolynium](https://x.com/AddPolynium) before
disclosing it publicly.

## Not in this repo

The web app, the Telegram bot, the MCP server, the forum, the indexing and pricing services, and the deployment and
operations tooling stay private. Everything needed to read, verify and integrate with the contracts is here.

## Links

- App: https://polynium.app
- Docs: https://polynium.app/docs
- Agentic DLMM: https://polynium.app/agentic
- MCP for agents: https://polynium.app/mcp
- PnL cards: https://polynium.app/pnl
- Forum: https://polynium.app/forum
- Verification: https://polynium.app/verify
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Telegram bot: https://t.me/polynium_bot
- X: https://x.com/AddPolynium
- Explorer: https://robinhoodchain.blockscout.com
- Liquidity Book v2.2: https://github.com/lfj-gg/joe-v2

## License

MIT. The contracts are derived from LFJ's Liquidity Book ([lfj-gg/joe-v2](https://github.com/lfj-gg/joe-v2),
copyright 2022 Joemart Ltd); its license is kept in [contracts/LICENSE-joe-v2](contracts/LICENSE-joe-v2) and every SPDX
header is kept. Polynium's own additions (PolyniumLens, the scripts, the SDK and the docs) are MIT, see [LICENSE](LICENSE).

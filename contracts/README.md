# Polynium contracts

Polynium is a discretized-liquidity AMM (DLMM) on Robinhood Chain (chain id 4663, an Arbitrum Orbit chain, gas coin
ETH). The contracts are LFJ's **Liquidity Book v2.2**, unchanged except for the LP token's name, plus a read-only lens.

- Source: [lfj-gg/joe-v2](https://github.com/lfj-gg/joe-v2) at commit `067c6ccf5b8ff1526d03fa3e4c65ec45d01c1f73`
  (main, 8 commits after tag v2.2.0; it carries the composition-fee fix 7e5b0b4 and LB's LBPair size reduction).
- License: MIT. LB's license is kept in [LICENSE-joe-v2](LICENSE-joe-v2) and every SPDX header is kept.
- Build: solc 0.8.20, evm `paris`, optimizer 800 runs (LB's own settings). No via-IR.
- Libraries: git submodules pinned to the same commits LB uses (forge-std `21577a0`, openzeppelin-contracts `4e7e6e5`,
  openzeppelin-contracts-upgradeable `b40cdf3`).

## What changed from Liquidity Book

| File | Change |
| --- | --- |
| `src/LBToken.sol` | `name()` is "Polynium DLMM Bins", `symbol()` is "PLYB". Nothing else. "PLYB" keeps LBPair 26 bytes under the EIP-170 limit (24,550 of 24,576). |
| `src/PolyniumLens.sol` | New. Read-only, gas-bounded views (below). |
| `script/` | New: `PolyniumPresets.sol` (the preset table), `PolyniumDeploy.sol` (deploy and check), `Deploy.s.sol` (the forge script). |
| `test/LBToken.t.sol` | Name and symbol assertions follow the rename. |
| `test/PolyniumLens.t.sol` | New (5 tests on LB's own test setup). |

Every other contract (LBFactory, LBPair, LBRouter, LBQuoter, libraries, interfaces) keeps its LB name and code.
The configuration differs from LB's own deployments:

- a 5% protocol share (500 basis points) on every preset (LB uses 500 to 2,500);
- every preset open to anyone (LB opens only 10, 25, 50 and 100);
- two bin steps LB does not have, 80 and 125, interpolated between their neighbours;
- legacy routing turned off: the router and quoter get `address(0)` for every V1, V2 and V2.1 argument.

## Configuration at launch

| Setting | Value |
| --- | --- |
| Owner and fee recipient | `0x10876e8D4338f51d19aD2d7ffdd7d8210ab40255` |
| Flash loan fee | `5e12` = 0.0005% (LB's default) |
| Protocol share | 500 = 5% of every swap fee (and of composition fees), on every preset |
| Quote assets | WETH `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` (18 dp, the router's wrapped native), USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (Global Dollar, 6 dp) |
| LBRouter | factory = Polynium's LBFactory, wnative = WETH, factoryV1 / legacyFactory / legacyRouter / factoryV2_1 = `address(0)` |
| LBQuoter | factoryV2_2 = LBFactory, routerV2_2 = LBRouter, every legacy argument `address(0)` |
| Pair creation | Open to anyone on every preset (LB's `isOpen = true`) |

The full record is in [deployments/robinhood.json](deployments/robinhood.json). The preset table (base factor, filter
and decay periods, variable fee control, max volatility accumulator, base and max fee per bin step) is in
[docs/fees.md](../docs/fees.md#presets) and [script/PolyniumPresets.sol](script/PolyniumPresets.sol).

## What the owner can do

These are LB's own powers; nothing is added.

- Change a pair's fee parameters: `setFeesParametersOnPair`. The protocol share is capped at 25% and the total fee at 10%.
- Set or remove hooks on a pair. This needs `LB_HOOKS_MANAGER_ROLE`, which no one held at launch.
- Hide a pair from routing (`setLBPairIgnored`).
- Add, change or remove presets; open or close them; add or remove quote assets.
- Set the fee recipient, the flash loan fee and the LBPair implementation used for future pairs.
- Sweep tokens sent to the router by mistake.
- Collect protocol fees, which go to the fee recipient.

The owner has no access to LP funds. Ownership is `Ownable2Step`, so a new owner must accept the transfer.

## PolyniumLens

The lens reads only and caps every call: up to 100 pairs per page, up to 1,001 bins per range, and each token
metadata call capped at 60k gas. Main calls:

- Pairs: `getPairCount()`, `getPairs(start, count)` and `getPair(pair)`. Each returns the tokens with decimals and
  symbols, bin step, active id and price, reserves, protocol fees, and fee parameters, including the fee a swap would
  pay now.
- `getPairsOf(tokenA, tokenB)`, `getPresets()`, `getQuoteAssets()`, `getTokens(list)`.
- Bins: `getBins(pair, fromId, toId)`, `getBinsAround(pair, left, right)` and
  `getNonEmptyBins(pair, fromId, toId, max)`.
- User bins: `getUserBins(pair, user, fromId, toId)` and `getUserBinsAround(pair, user, left, right)`. They return
  balance, supply and the amounts a withdrawal returns now.

`getPair` and the bin views revert with `PolyniumLens__NotAPolyniumPair` for an address that is not a pair of this
factory.

## Notes for integrators

- **Starting price.** Anyone can create a pair, and its creator picks the starting bin. A pair at a wrong price is
  arbitraged back by the first swaps. Liquidity added before that is exposed, so compare the active price with a
  reference price before adding.
- **Zero-share bins revert.** LB reverts the whole deposit (`LBPair__ZeroShares`) if any listed bin would receive
  nothing. Pass `amountX` and `amountY` to `buildDistribution` in [`sdk/src/strategy.js`](../sdk/src/strategy.js) and it
  leaves those bins out.
- **Block numbers.** Robinhood Chain is an Arbitrum Orbit chain, so `block.number` inside the EVM is the parent chain's
  number. Use RPC block numbers (receipts, logs) for indexing.
- **Native ETH.** The router's native paths (`addLiquidityNATIVE`, `swapExactNATIVEForTokens`, `removeLiquidityNATIVE`
  and the rest) wrap and unwrap through WETH.
- **Multicall3** is deployed on Robinhood Chain at `0xcA11bde05977b3631167028862bE2a173976CA11`.

## Build and test

```sh
git submodule update --init --recursive   # from the repo root, if you cloned without --recursive
forge build
forge test                                # 319 unit tests: LB's own suite + PolyniumLens
```

The unit tests are LB's suite plus `PolyniumLens.t.sol`. Three LB test files are left out:
`LBRouter.t.sol`, `LBQuoter.t.sol` and `LBQuoterPriority.t.sol`. They need an Avalanche archive node and LB's V1, V2 and
V2.1 deployments, so they test legacy routing that Polynium turns off with `address(0)`. From `test/integration/`, only
`Addresses.sol` is kept, because `TestHelper` imports it.

## Deploying

`script/Deploy.s.sol` deploys the five contracts (LBFactory, the LBPair implementation, LBRouter, LBQuoter,
PolyniumLens), sets the implementation, the two quote assets and the twelve presets, checks the result with
`PolyniumDeploy.check`, and writes `deployments/<DEPLOY_NAME>.json`. It refuses any chain but 4663.

```sh
forge script script/Deploy.s.sol --rpc-url robinhood            # simulate only
```

Broadcasting is up to you (`--broadcast` with your own signer). The deployed contracts are verified on Sourcify
(exact match) and can be compared against this source.

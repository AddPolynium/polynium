# Positions and creating a pool

## Positions

Your share of each bin is a token your wallet holds, one balance per bin (`LBToken`, an ERC-1155-like token named
"Polynium DLMM Bins", symbol `PLYB`). Nothing is staked or locked: withdraw some or all of it whenever you like.
Fees accrue inside the bins and are paid out with your withdrawal.

While the price is inside your range you earn fees. When the price leaves your range, your liquidity sits entirely in
one token and earns nothing until the price comes back, or until you move it.

`PolyniumLens.getUserBins(pair, user, fromId, toId)` and `getUserBinsAround(pair, user, left, right)` return, for each
bin, your balance, the bin's total supply and the amounts a withdrawal would return now.

## Creating a pool

Anyone can create a pool with `LBFactory.createLBPair(tokenX, tokenY, activeId, binStep)`:

- `tokenY` must be a quote asset of the factory: USDG (Global Dollar) or WETH.
- `binStep` must be one of the open presets (all twelve are open).
- `activeId` is the starting bin, which sets the starting price.

There is one pool per token, quote asset and bin step. Creating a pool adds no liquidity; the first liquidity is added
separately through the router.

The creator picks the starting price. A pool opened at a wrong price is arbitraged back by the first swaps, and any
liquidity added before that is exposed. Compare the active price with a reference price (another Polynium pool of the
pair, or the token's deepest pool elsewhere on Robinhood Chain) before you add.

## Native ETH

ETH is held as WETH (`0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73`) inside pools. The router's native paths
(`addLiquidityNATIVE`, `swapExactNATIVEForTokens`, `removeLiquidityNATIVE` and the rest) wrap and unwrap it, so a wallet
spends and receives plain ETH.

## Stock tokens

The stock tokens on Robinhood Chain are issued by Robinhood, not by Polynium; each carries its share's ticker (NVDA,
TSLA, SPY and so on). Robinhood's terms apply to holding and redeeming them. Tokenized shares can trade while their
underlying market is closed, and their price can jump when it reopens; a pool's bins absorb that jump.

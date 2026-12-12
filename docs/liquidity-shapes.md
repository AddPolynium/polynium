# Liquidity shapes

When you add liquidity you pick a range of bins around the price and a shape. Your two tokens are spread over the range
in one transaction: token Y into the bins below the price, token X into the bins above, and both into the active bin.

| Shape | Spread | Suits |
| --- | --- | --- |
| Spot | The same in every bin | Most pairs, a steady share of fees wherever the price goes |
| Curve | Most near the price, tapering to the edges | Calm or pegged pairs, the most fees while the price stays close |
| Bid-Ask | Most at the edges, least at the price | Volatile pairs, catching large moves in either direction |

## How a shape becomes a deposit

The router's `addLiquidity` takes a list of bin offsets (`deltaIds`) and two distributions (`distributionX`,
`distributionY`), each in units of 1e18 = 100% of the amount. [`sdk/src/strategy.js`](../sdk/src/strategy.js) builds
them:

- `buildDistribution({ strategy, activeId, binsLeft, binsRight, amountX, amountY })` returns `deltaIds`,
  `distributionX` and `distributionY`. Each side sums to exactly 1e18.
- With Spot, the active bin takes half a share from each side.
- Curve and Bid-Ask are mirror images: Curve peaks at the active bin, Bid-Ask at the edges.
- If the range lies entirely on one side of the active bin, only one token is used.
- `previewAmounts(dist, amountX, amountY)` shows what each bin receives (amount × share / 1e18; the rest is refunded).

## Price movement before the deposit lands

The deposit carries the active id you saw (`activeIdDesired`) and a tolerance (`idSlippage`, 5 bins by default in the
SDK). If the price moves within that tolerance before the transaction lands, the shape follows it. If it moves further,
the deposit is refused, so nothing lands far from where you meant.

## Bins that would receive nothing

Liquidity Book reverts the whole deposit (`LBPair__ZeroShares`) if any listed bin would receive nothing. Pass `amountX`
and `amountY` to `buildDistribution` and it leaves those bins out.

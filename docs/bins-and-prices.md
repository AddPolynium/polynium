# Bins and prices

A pool holds two tokens: the base token **X** and the quote token **Y**. Its prices are a ladder of **bins**, each one
step above the last. The step is the pool's **bin step**, in basis points: at bin step 10, each bin's price is 0.10%
above the one below.

![Bins ladder](../assets/dlmm-bins.svg)

## The price of a bin

Bin ids are `uint24`. The bin whose raw price is exactly 1 is id `2^23` (8,388,608). The raw price of bin `id` is

```
price(id) = (1 + binStep / 10,000) ^ (id - 2^23)
```

in units of Y per X, before decimals. To show it in whole tokens, multiply by `10^(decimalsX - decimalsY)`. On chain the
price is a 128.128 fixed-point number (`LBPair.getPriceFromId`, `LBPair.getIdFromPrice`). The SDK has the same math in
[`sdk/src/math.js`](../sdk/src/math.js) (`getPriceFromId128`, `getIdFromPrice128`, `priceFromId`, `idFromPrice`), checked
against values produced by the contracts.

## The active bin

Exactly one bin is **active**: it holds both tokens and sets the pool's price.

- Bins below the active bin hold only token Y.
- Bins above the active bin hold only token X.

## How a swap moves through bins

A swap trades at the active bin's fixed price until that bin runs out of the token being bought, then moves to the next
bin. A trade that fits inside one bin has no slippage; a bigger one walks through as many bins as it needs.

- Buying X (paying Y) empties X from the active bin and moves the active id up.
- Buying Y (paying X) empties Y from the active bin and moves the active id down.

## Bin steps on Polynium

Twelve bin steps are open to anyone: 1, 2, 5, 10, 15, 20, 25, 50, 80, 100, 125 and 200 basis points. Smaller steps suit
calm or pegged pairs; larger steps suit volatile pairs. There is one pool per token pair and bin step.

# PnL cards

[polynium.app/pnl](https://polynium.app/pnl) makes a card for one DLMM position: one wallet in one Polynium pool.
Every number on the card is read from Robinhood Chain when the card is made. Nothing is typed in by hand, and no
number comes from a database of ours.

## What is read

- **Put in.** Every `DepositedToBins` event of the pair whose `to` is the wallet. Each event lists the bins and the
  amounts of both tokens that went into each one.
- **Took out.** Every burn of the wallet's shares: an LBToken `TransferBatch` from the wallet to the zero address.
  The pair's `WithdrawnFromBins` event in the same transaction gives the token amounts that came out.
- **Holds now.** For each bin the wallet holds shares in: `balanceOf(wallet, id)` times the bin's reserves, divided by
  the bin's total supply, at the latest block.

## How it is valued

Everything is valued in the pool's quote token (token Y: USDG or ETH).

- Each deposit and each withdrawal is valued at the price of its own moment, read from the event's own bins: the bin
  that holds both tokens, or else the edge between the bins that hold only the quote token and the bins that hold only
  the base token.
- "Holds now" is valued at the pool's price at the latest block.

```
PnL   = took out + holds now - put in
PnL % = PnL / put in
```

Swap fees stay in the bins, so they are already inside "took out" and "holds now".

## What is not counted

- Shares sent from one wallet to another are not followed.
- Gas is not counted.

## Checking a card

The card's footer shows the wallet, the block the numbers were read at and the time in UTC. The same events can be
read from any Robinhood Chain RPC or from the [explorer](https://robinhoodchain.blockscout.com), so anyone can redo
the sum.

A card shows the past numbers of one position. It is not advice and says nothing about what comes next.

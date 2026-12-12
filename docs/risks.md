# Risks

- **Smart contracts.** Liquidity Book's code has been audited for LFJ. Polynium's own changes and PolyniumLens have not
  been audited separately. Use amounts you can afford to lose.
- **Price moves.** As the price crosses your bins, your liquidity converts from one token to the other. You can end up
  holding more of the token that fell.
- **Out of range.** A position outside the price earns nothing.
- **Starting price.** Anyone can create a pool at any starting price. Liquidity added before the price is corrected can
  be taken by arbitrage.
- **Stock tokens.** Their value depends on their issuer and on markets that close, open and gap.
- **Admin powers.** The factory owner holds Liquidity Book's standard powers (fee parameters within LB's caps, presets,
  quote assets, the fee recipient, hiding a pair from routing). The owner has no access to LP funds. See
  [contracts/README.md](../contracts/README.md#what-the-owner-can-do).
- **No advice.** Nothing here is financial advice. Polynium is software; you control your own wallet and transactions.

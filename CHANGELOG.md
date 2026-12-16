# Changelog

What changed in Polynium, newest first. Dates are UTC. The app is at [polynium.app](https://polynium.app). This repo
holds the contracts, the SDK, the reference agent, the verification work and the docs. The app, the Telegram bot and
the MCP server are not part of it, but their changes are listed here too.

## 2026-12-16

- **Agentic DLMM** released. An agent keeps your liquidity near the price, inside rules you write first: it holds,
  places or re-places your bins and never goes past your budget. It opens Dec 17, 12:00 UTC for the registered top 50
  $POLYNIUM holders at the Dec 16, 20:00 UTC snapshot, and Dec 17, 18:00 UTC for everyone.
  [polynium.app/agentic](https://polynium.app/agentic), [polynium.app/beta](https://polynium.app/beta)
- **Reference agent** published in this repo: [`agent/`](agent/). It plans through the MCP server, checks each plan
  on your machine against your rules, and sends nothing unless you pass `--send`.
- **PnL cards** at [polynium.app/pnl](https://polynium.app/pnl): a card to share for any DLMM position, every number
  read from the chain. How the numbers are read: [docs/pnl-cards.md](docs/pnl-cards.md).
- **Polynium Forum** at [polynium.app/forum](https://polynium.app/forum): threads and replies signed by a wallet, and
  PnL cards posted straight from /pnl.
- **Pool page on phones**: the pool and its bins come first, then Add, Withdraw and Swap. The bins grow in from the
  pool price, tap targets are larger, and chart times are in UTC.
- **Telegram**: `/agent` in [@polynium_bot](https://t.me/polynium_bot) runs Agentic DLMM from chat.
- **DLMM PRO guide** at [polynium.app/pro](https://polynium.app/pro).
- Header: Agentic and Forum up front, the guides under More.

## 2026-12-15

- **Pool page as a DLMM terminal**: the bins chart, the price chart and the action panel side by side, with a PRO
  badge.
- **Partial withdraw**: take out a range of bins, one token's bins, or a share of the position.
- **Auto-fill** for two-sided deposits: type one amount and the other follows the shape.
- **MCP 1.1.0**: `get_position`, `plan_position` and `plan_rebalance`, which return unsigned transactions only.
- [polynium.app/agentic](https://polynium.app/agentic): the loop, the rules, the MCP tools, the reference agent and the
  risks.

## 2026-12-13

- **Aristotle**, the formal verification AI from Harmonic: run 1 proved the five fee properties (P9 to P13) and run 2
  the seven price properties (P1 to P7), on the Rust reference of the bin math. 12 of the 15 properties are proved.
  Results: [verification/results/](verification/results/).
- **MCP server** at `https://polynium.app/api/mcp`, read-only: `list_pools`, `get_pool`, `quote_swap`,
  `get_verification` and `polynium_info`. [polynium.app/mcp](https://polynium.app/mcp)

## 2026-12-12

- **Polynium launched on Robinhood Chain** (chain id 4663): LBFactory
  [`0x54cF40D38301B898A9F810FF56695F2f41f5A79a`](https://robinhoodchain.blockscout.com/address/0x54cF40D38301B898A9F810FF56695F2f41f5A79a),
  WETH and USDG as quote assets, 15 pools seeded.
- **$POLYNIUM**: `0xc5249815a254c5d2c3694e5c7ea1fd0298b34b34`.
- **This repo** went public: the contracts (Liquidity Book v2.2 fork with PolyniumLens), the SDK and the docs. Later
  that day: the Rust reference of the bin math, matched on 8,454 vectors recorded from the contracts.
- [polynium.app/verify](https://polynium.app/verify): formal verification with Aristotle, property by property.
- Pools dashboard: an advanced view with protocol numbers from on-chain swap stats.
- [@polynium_bot](https://t.me/polynium_bot) on Robinhood Chain: swaps, liquidity, new pools and range alerts.

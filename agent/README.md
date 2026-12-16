# Polynium reference agent (Agentic DLMM)

A small program that keeps your liquidity on [Polynium](https://polynium.app) (a DLMM on Robinhood Chain, chain id 4663) around the active bin, inside rules you write first.

## What it does

Every pass (every 300 seconds by default, or once with `--once`), for each pool in your rules:

1. It asks Polynium's MCP server what to do, with the `plan_rebalance` tool. The server reads the pool and your bins on chain and answers one of:
   - **hold**, with the reason (in range, inside your trigger, waiting for your interval, nothing to place);
   - **place**: you hold no bins in this pool, so your budget goes in, in your shape, around the active bin;
   - **replace**: the active bin has left your range by more than your trigger and your interval has passed, so all of your bins in this pool come out and what comes back goes in again, capped by your budget, in your shape around the current active bin.
2. It checks the answer on your machine against the same rules (see "Checks" below).
3. Without `--send` it prints the transactions it would send and stops there. This is the default.
4. With `--send` it signs them with your key, sends them in order and waits for each receipt. It stops at the first one that would fail or fails.

It keeps a small state file with the time of its last action in each pool, so your interval holds across restarts.

## Your key and your rules stay on your machine

- The key is read from the `PRIVATE_KEY` environment variable, used to sign on this machine, and never printed, logged, written to disk or sent anywhere.
- Your rules file and state file stay on your machine. Each pass sends the MCP server your wallet address, the pool address and your rules, so it can plan; nothing else.
- The MCP server holds no keys and never signs or sends anything. It returns unsigned transactions; this program decides whether to sign them.
- Transactions go to the RPC you choose with `--rpc`.

## Run it

Needs Node.js 20 or later. This folder stands on its own: `lib/dlmm/` is the same rules and transaction code the MCP server uses, copied as is.

Get it from GitHub ([AddPolynium/polynium, folder `agent`](https://github.com/AddPolynium/polynium/tree/main/agent)) or straight from polynium.app:

```sh
mkdir polynium-agent && cd polynium-agent
for f in polynium-agent.mjs polynium-agent.test.mjs package.json package-lock.json rules.example.json README.md \
         lib/dlmm/abi.js lib/dlmm/agent.js lib/dlmm/calls.js lib/dlmm/index.js lib/dlmm/math.js lib/dlmm/strategy.js; do
  curl -fsS --create-dirs -o "$f" "https://polynium.app/agent/$f"
done
```

Then:

```sh
npm ci
npm test                              # the local checks, offline
cp rules.example.json rules.json      # then edit it

# a dry run for any wallet: prints the plan and the transactions, sends nothing
node polynium-agent.mjs --rules rules.json --owner 0xYourWallet --once

# sign and send, one pass
PRIVATE_KEY=0x... node polynium-agent.mjs --rules rules.json --send --once

# sign and send, every 10 minutes, until Ctrl-C
PRIVATE_KEY=0x... node polynium-agent.mjs --rules rules.json --send --every 600
```

| Option | Default | |
|---|---|---|
| `--rules <file>` | `./rules.json` | your rules |
| `--once` | off | one pass, then exit |
| `--every <seconds>` | `300` | time between passes (at least 30) |
| `--send` | off | sign with `PRIVATE_KEY` and send; without it nothing is sent |
| `--owner <address>` | the key's address | the wallet to plan for in a dry run without a key |
| `--mcp <url>` | `https://polynium.app/api/mcp` | the MCP endpoint (or env `POLYNIUM_MCP`) |
| `--rpc <url>` | `https://rpc.mainnet.chain.robinhood.com` | Robinhood Chain RPC for checks and sending (or env `RPC_URL`) |
| `--state <file>` | `polynium-agent.state.json` next to the rules | last action time per pool |
| `--router <address>` | `0xC451Ab41cfdFF232223DfAc5cd7Bcb5fb9A0EBA3` | the Polynium router every deposit and removal must go to |

## Rules

```json
{
  "defaults": { "strategy": "curve", "binsLeft": 10, "binsRight": 10, "trigger": 2, "minIntervalSec": 3600 },
  "pools": [
    { "pair": "0x2cb45e894b099a80e501cdfcfa807d389d00c4b7", "maxAmountX": "20000000000000000", "maxAmountY": "30000000" }
  ]
}
```

Any field can sit in `defaults` or in a pool (the pool's own wins).

| Rule | Field | |
|---|---|---|
| Which pools | `pools` | the allowlist of pair addresses (up to 20). Nothing is planned or sent for any other pool. |
| How much | `maxAmountX`, `maxAmountY` | the most of token X and token Y ever added to the pool in one place or replace, in raw units as strings (ETH has 18 decimals: 0.02 ETH is `"20000000000000000"`; USDG has 6: 30 USDG is `"30000000"`). A side left out is 0. At least one must be above 0. Anything above the budget that comes back from a removal stays in your wallet. |
| How wide | `strategy`, `binsLeft`, `binsRight` | `spot` (the same in every bin), `curve` (most near the active bin) or `bidask` (most at the edges); bins below and above the active bin, 0 to 100 each. |
| How often | `trigger`, `minIntervalSec` | act only when the active bin is more than `trigger` bins outside the range (default 0), and at most once per `minIntervalSec` seconds per pool (default 3600, at least 60). |
| Limits per transaction | `slippageBps`, `idSlippage` | minimum amounts at this slippage (default 50 = 0.5%, up to 500), and how many bins the active bin may move before a deposit is refused (default 5, up to 50). |

Every deposit and removal also carries a 20 minute deadline, as in the Polynium app.

## Checks before anything is sent

Whatever the MCP server answers, the agent sends nothing unless all of these hold on your machine:

- the pool is in your `pools` and your interval since this agent's last action there has passed;
- the pair's tokens and bin step are read over your RPC, and the Polynium factory confirms the pair;
- every transaction is an ERC20 `approve`, `approveForAll` on the pair, `removeLiquidity(NATIVE)` or `addLiquidity(NATIVE)`, in that order, on chain 4663, to the pool's tokens, the pair or the Polynium router;
- approvals are for the router and within your budget; withdrawals, shares and refunds go to your own address only;
- the deposit is within your budget, inside `binsLeft` / `binsRight`, no looser than your `slippageBps` and `idSlippage`, and sends ETH only as the WETH side of the deposit;
- a place removes nothing; a replace removes once and deposits once.

If any check fails it logs `refused` with the reasons and moves on.

## Output

One JSON object per line: `start`, `plan` (decision, reason, active bin, range), `refused`, `checked`, `would_send` (dry run: target, value, description and calldata), `sent`, `receipt`, `stopped`, `done`, `error`, `end`. `examples/fork-run.log` is a full run against a local fork of Robinhood Chain (made by `tools/agent-fork.sh`; nothing in it was sent to Robinhood Chain).

## What to know before you use it

- **Out of range earns nothing.** Liquidity outside the active bin earns no fees. With a trigger or an interval, your liquidity can sit out of range for a while before the agent acts.
- **Price moves convert your liquidity from one token to the other.** As the active bin crosses your bins, they turn into the other token. Once the active bin has left your range, every bin holds one token only, so a replace puts that one token back on one side of the active bin: you may end up holding more of the token that fell, and a replace does not swap it back.
- **Each action costs gas**, paid in ETH from your wallet: a replace is up to four transactions (approve, approveForAll, remove, add). Keep ETH for gas. Narrow ranges and short intervals act more often and pay more gas.
- **A replace is several transactions.** If the removal lands and the deposit does not (the active bin moved past `idSlippage`, the deadline passed, not enough ETH for gas), your tokens sit in your wallet until the next pass, which then places them as a new position once your interval has passed.
- **Software.** This is a reference program and Polynium's contracts are software; either can have bugs. Start with a dry run and small budgets.
- **Not advice.** Nothing here is financial advice. You choose the pools, the amounts and the rules, and you control your key.

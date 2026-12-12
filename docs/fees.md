# Fees

Every swap pays a fee made of two parts:

- **Base fee**, fixed by the pool's bin step and base factor: `baseFactor * binStep * 1e10`, where 1e18 = 100%.
- **Variable fee**, which grows when swaps cross many bins in a short time and decays back to zero as the market calms:
  `(volatilityAccumulator * binStep)^2 * variableFeeControl / 100` (rounded up). It pays liquidity providers more exactly
  when holding liquidity is riskiest.

The total fee of a swap is capped at **10%** (`Constants.MAX_FEE = 0.1e18`).

## Who gets the fee

- **95%** goes to the liquidity in the bins the swap crosses, shared by each provider's part of each bin. Fees stay
  inside the bins and are paid out when a provider withdraws.
- **5%** goes to the protocol (protocol share 500 basis points on every preset). Liquidity Book caps the protocol share
  at 25% (`Constants.MAX_PROTOCOL_SHARE = 2,500`).

The same split applies to composition fees, which LB charges when a deposit into the active bin changes its token mix.

## How the variable fee moves

The pair keeps a volatility accumulator: a reference value plus 10,000 for every bin the active id has moved away from
its reference id, capped at the preset's `maxVolatilityAccumulator`. When a swap comes at least `filterPeriod` seconds
after the last one, the reference id moves to the current active id and the reference value is cut to
`reductionFactor` (in basis points) of the accumulator; after `decayPeriod` seconds without swaps it resets to zero.

## Presets

Filter and decay periods are in seconds; reduction factor is in basis points. Max fee is the base fee plus the variable
fee at `maxVolatilityAccumulator`.

| Bin step | Price step | Base factor | Filter (s) | Decay (s) | Reduction | Var. fee control | Max vol. acc. | Base fee | Max fee |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.01% | 20,000 | 10 | 120 | 5,000 | 2,000,000 | 100,000 | 0.02% | 0.04% |
| 2 | 0.02% | 15,000 | 10 | 120 | 5,000 | 500,000 | 250,000 | 0.03% | 0.155% |
| 5 | 0.05% | 8,000 | 30 | 600 | 5,000 | 120,000 | 300,000 | 0.04% | 0.31% |
| 10 | 0.10% | 10,000 | 30 | 600 | 5,000 | 40,000 | 350,000 | 0.10% | 0.59% |
| 15 | 0.15% | 10,000 | 30 | 600 | 5,000 | 30,000 | 350,000 | 0.15% | 0.977% |
| 20 | 0.20% | 10,000 | 30 | 600 | 5,000 | 20,000 | 350,000 | 0.20% | 1.18% |
| 25 | 0.25% | 10,000 | 30 | 600 | 5,000 | 15,000 | 350,000 | 0.25% | 1.398% |
| 50 | 0.50% | 8,000 | 120 | 1,200 | 5,000 | 10,000 | 250,000 | 0.40% | 1.963% |
| 80 | 0.80% | 8,000 | 228 | 1,200 | 5,000 | 8,500 | 175,000 | 0.64% | 2.306% |
| 100 | 1.00% | 8,000 | 300 | 1,200 | 5,000 | 7,500 | 150,000 | 0.80% | 2.488% |
| 125 | 1.25% | 9,125 | 345 | 1,200 | 5,000 | 6,875 | 130,000 | 1.141% | 2.956% |
| 200 | 2.00% | 12,500 | 480 | 1,200 | 5,000 | 5,000 | 100,000 | 2.50% | 4.50% |

The values are Liquidity Book v2.2's own mainnet presets, except bin steps 80 and 125, which LB does not have. Those two
are interpolated in bin step between their neighbours (see [`PolyniumPresets.sol`](../contracts/script/PolyniumPresets.sol)).
The factory owner can change a pair's fee parameters within LB's limits (total fee at most 10%, protocol share at most 25%).

## Flash loans

LB pairs offer flash loans. The fee is set on the factory: `5e12` = 0.0005% (LB's default), capped at 10%.

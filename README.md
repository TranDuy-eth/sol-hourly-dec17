[![Free Solana Hourly Bars Sprint](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![Rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/TranDuy-eth/sol-hourly-dec17/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)
[![Reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/TranDuy-eth/sol-hourly-dec17/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e)

# Causal Mean-Reversion Bounce Bot (Solana 1H Bars)

100% causal, deterministic hourly Solana trading bot built for [Free Solana Hourly Bars Sprint](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e).

## Strategy & Dev Verification
- **Signal:** Causal 14h RSI + 24h rolling return Z-score oversold bounce (`EMA_12` vs `EMA_48` structural regime filter + `2490 bps` per-symbol cap).
- **Dev Net PnL:** `+310.753698 USDC` (`+1,180.09 USDC` vs `buy-and-hold` `-869.34 USDC`), `92.86%` win rate over `28` trades, `0.99%` max drawdown, `+239.40 USDC` at 2x fees.

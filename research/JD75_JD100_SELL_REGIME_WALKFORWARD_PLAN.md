# JD75 / JD100 SELL follow-up: regime-aware walk-forward study

## Scope and safety
This is a research specification only. Use completed historical H1 candles. Do not subscribe to live ticks, run forward tests, send Telegram alerts, place orders, or modify production configuration. Keep all code, reports, and workflow runs on `research/jd75-jd100-buy-strategy-study`.

## Audit findings before extending the study
- The current SELL script is isolated from production and its report explicitly disables forward testing, Telegram, execution, and production mutation.
- The current strategy names and comments are not consistently descriptive: for example, `failed_breakout_reclaim` is actually a bearish rejection after sweeping the prior 20-bar high, not a downside-break reclaim. Rename/report the setup precisely before interpreting it.
- `priorHigh` and `priorLow` are calculated as the 20-bar lowest low and highest high respectively; their variable names are inverted. This is not automatically a calculation error, but it makes review error-prone and should be corrected to `priorSupport` and `priorResistance`.
- The existing 365-day exit-sensitivity grid has already exposed its holdout to multiple configurations. Those holdout figures are exploratory and must not be promoted as fresh out-of-sample evidence.

## Next experiment
1. Preserve the existing baseline report unchanged for traceability.
2. Correct naming/comments and add explicit unit tests for each bearish setup's candle direction, trend alignment, structure level, entry timing, stop, target, and same-candle ambiguity.
3. Use a predeclared, fixed set of regime definitions:
   - Bear trend: EMA20 < EMA50 < EMA100 and EMA20/EMA50 slopes negative over five completed candles.
   - Neutral/range: EMA20 and EMA50 not directionally aligned, or their separation is small relative to ATR.
   - Volatility: ATR(14) percentile within a trailing 200-bar distribution; compare low, middle, and high volatility bands without selecting cutoffs on the final test segment.
4. Evaluate only the previously identified families: JD75 failed-breakout rejection and breakout-retest; JD100 EMA pullback and breakout-confirmation.
5. Use chronological expanding walk-forward folds. For each fold, define thresholds using earlier data only, then score the next unseen block. Aggregate only out-of-sample fold trades. Never optimize on the final fold.
6. Report each market/family/regime with signal count, resolved count, wins, losses, win rate, expectancy in R, ambiguous exits, timeouts, and fold-by-fold stability.
7. A candidate is not qualified merely by crossing 50%. Require at least 50 resolved out-of-sample trades overall, at least 50% win rate, positive expectancy after a conservative cost/slippage allowance, and no single fold responsible for most profits. If sample size is lower, label it inconclusive.
8. If data coverage is incomplete or a family has too few trades, report that limitation and stop rather than loosening rules.

## Current research conclusion
No robust candidate is established yet. JD75 has exploratory SELL leads; JD100's tested variants are around breakeven. The next study must test whether a market-regime filter improves *out-of-sample* performance rather than continuing to tune exits on the same holdout.

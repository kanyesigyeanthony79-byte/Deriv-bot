# JD75 / JD100 market-structure BUY research

Historical-only H1 research. This workflow is isolated to this research branch and does not alter production routing, Telegram, or execution.

## Methods under test
- Liquidity sweep and reclaim: price trades below a previously confirmed swing low and the completed candle closes back above it.
- Bullish break of structure (BOS) retest: a completed candle breaks a confirmed swing high; a later candle retests the broken level and closes above it.
- Change of character (CHoCH) displacement: a bullish break of a confirmed swing high after the prior structure state was not bullish, with body size at least 0.8 ATR.
- Confluence: sweep, bullish BOS, bullish displacement and a three-candle bullish fair-value gap on the same completed candle.

## Anti-lookahead controls
A pivot uses three candles on each side and is not available to the strategy until all three right-side candles have closed. Entries are at the next H1 open after the completed signal candle. No intrabar signal is used.

## Evaluation
- Fixed 2R target, structure/ATR-based stop, 48 H1 candle maximum holding period.
- 12 H1 candle cooldown per strategy.
- Chronological 50% training, 25% validation, 25% final holdout.
- Same-candle stop/target conflicts are ambiguous and excluded from resolved win-rate calculations.
- Timeouts and ambiguous outcomes are reported separately.
- No parameter tuning on the final holdout. Treat small samples as inconclusive.

## Known limits
This study currently requests up to 730 days, but Deriv history availability may be shorter. Actual first/last candle epochs and coverage must be checked in each artifact before interpreting results. These are research hypotheses, not production-ready trading rules.

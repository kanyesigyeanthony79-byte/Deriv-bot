# JD75 / JD100 Expanded Price-Action Research Plan

Status: design specification only. This file does not activate signals or change production.

## Objective
Expand historical-only research beyond the existing EMA/momentum/breakout SELL and BUY studies. Test recognisable discretionary trading frameworks as explicit, reproducible rules on JD75 and JD100. Do not assume popularity or a trader's reputation implies an edge.

## Candidate families to operationalise

### Structure and trend
1. Swing market-structure continuation: confirmed higher-high/higher-low or lower-low/lower-high sequence, entry on a pullback to the broken swing level.
2. Break of structure (BOS) retest: close beyond a confirmed swing, then retest and rejection of the level.
3. Change of character (CHoCH) reversal: first confirmed break against the prior swing sequence, followed by a retest trigger.
4. Trendline break-and-retest: mechanically defined pivots, minimum touch count and objective line construction.
5. Range expansion / opening-range analogue: breakout from a rolling, fixed-length consolidation range, followed by retest. No exchange-session assumptions on synthetic indices.

### SMC / ICT-inspired liquidity concepts
6. Liquidity sweep of equal highs/lows: objectively clustered swing levels, wick through, close back inside, then confirmation.
7. Stop-run / swing-failure pattern: sweep of a prior confirmed high/low with close back across it.
8. Fair value gap (FVG) retracement: three-candle imbalance with minimum size in ATR units; entry only on first revisit.
9. Order-block retest: last opposing candle before a confirmed displacement/BOS; define candle bounds and invalidation mechanically.
10. Breaker-block retest: failed order block that flips role after a confirmed close through it.
11. Mitigation-block retest: define from a failed continuation leg and retest; keep distinct from order blocks.
12. Premium/discount location: use a confirmed dealing range midpoint; test long entries only in discount and shorts only in premium, paired with a separate trigger.
13. Displacement + FVG: impulse candle body/range threshold in ATR units, followed by first FVG retracement.
14. Judas-swing-style false breakout: rolling range sweep and close back inside; do not use time-of-day/session narratives unless the data supports a stable session definition.

### Classical price action
15. Pin-bar / rejection candle at a pre-defined swing or range boundary.
16. Engulfing candle at a pre-defined structure level.
17. Inside-bar compression breakout with volatility and trend filters.
18. Two-legged pullback / measured pullback continuation, with swing legs algorithmically defined.
19. Support/resistance retest: levels derived only from prior confirmed pivots; cluster tolerance expressed in ATR.
20. Failed breakout / false-break reversal, distinct from the existing setup only if its trigger and level construction are materially different.

### Auction / volatility / alternative confirmation
21. Wyckoff-style spring and upthrust: range context, penetration and reclaim, plus a minimum range-duration rule.
22. Volatility contraction to expansion: ATR percentile contraction followed by range break and retest.
23. Fibonacci retracement confluence: levels anchored to confirmed pivots, tested as a standalone location filter rather than discretionary chart drawing.
24. Volume/tick-activity confirmation: only if the Deriv historical feed provides a meaningful and consistent tick-volume field. Treat as exploratory; synthetic-index tick volume is not centralised traded volume.
25. VWAP / volume-profile concepts: do not include in the primary test unless a defensible volume source and session convention exist. Price-only proxies must be labelled as proxies, not true volume profile.

## Testing protocol
- Historical data only; completed candles only; entries on the next candle open after confirmation.
- First inspect available candle coverage, timestamp continuity, and OHLC integrity for each market/timeframe. Report actual coverage; never describe a requested period as available if the API returns less.
- Use chronological train / validation / untouched holdout or expanding walk-forward folds. Freeze definitions before inspecting holdout results.
- Use the same execution assumptions across families: pre-declared stop, target, max holding period, cooldown, and conservative handling of same-candle stop/target ambiguity.
- Report per market, direction, timeframe, setup family, regime and fold: eligible setups, executed signals, resolved count, wins, losses, win rate, average win/loss, expectancy in R, drawdown, costs and sample size.
- Require at least 50 resolved out-of-sample trades, >=50% win rate and positive expectancy after a conservative 0.05R cost allowance; also require consistency across folds. These are research gates, not guarantees.
- Avoid parameter fishing: use a small pre-registered set of thresholds and disclose every tested variant. No repeated holdout optimisation.
- Compare each new family against a simple baseline and against existing strategies. Deduplicate overlapping triggers so one market move is not counted as many independent wins.
- Do not combine all concepts into a single discretionary "SMC/ICT" score. Test components individually first; test confluence only after components have independent evidence.

## Safety / operational boundary
This research is strictly historical. No forward testing, Telegram alerts, production configuration changes, or trade execution. No strategy is promoted based on a small sample or win rate alone.

# Six-market SMC / ICT / Market-Structure / Price-Action Research

Status: staged historical research programme. No production activation.

## Markets in scope
- R_10 — Volatility 10 Index
- R_25 — Volatility 25 Index
- R_50 — Volatility 50 Index
- R_75 — Volatility 75 Index
- JD100 — Jump 100 Index
- JD50 — Jump 50 Index (new addition)

The previous five-market scope is preserved and JD50 is added as a sixth market.

## Strategy families to test independently
1. Confirmed swing structure: HH/HL and LH/LL continuation.
2. Break of Structure (BOS) and retest.
3. Change of Character (CHoCH) / Market Structure Shift (MSS).
4. Liquidity sweep of confirmed swing highs/lows.
5. Equal-high / equal-low liquidity sweep and reclaim.
6. Swing-failure pattern / stop-run reversal.
7. Fair Value Gap (FVG) first retracement.
8. Displacement followed by FVG retracement.
9. Order-block retest.
10. Breaker-block retest.
11. Mitigation-block retest.
12. Premium/discount location within a confirmed dealing range.
13. Combined liquidity sweep + structure shift (tested only after component tests).
14. Pin-bar rejection at objective structure levels.
15. Engulfing candle at objective structure levels.
16. Inside-bar compression breakout.
17. Two-legged pullback continuation.
18. Support/resistance retest from confirmed pivots.
19. False-break reversal at a rolling range boundary.
20. Trendline break-and-retest using algorithmic pivots.
21. Wyckoff spring and upthrust in a sufficiently established range.
22. Volatility contraction-to-expansion breakout and retest.
23. Fibonacci retracement from confirmed pivots (objective levels only).
24. Tick-activity confirmation only if the historical feed contains a usable field; tick volume is not treated as centralised traded volume.

## Instrument-specific caution
ICT concepts often depend on exchange sessions, kill zones, daily opens, and institutional order flow. Deriv synthetic indices trade continuously and do not represent a centralised exchange order book. Session-based narratives, true order-flow claims, and volume-profile claims must not be assumed to transfer. Only objectively measurable price-based definitions are eligible unless the feed supports the additional data.

## Research design
- Primary timeframe: M15 completed candles, consistent with the existing five-market research context. H1 context may be used only when its own candle coverage is complete and aligned. Do not fabricate missing timeframes.
- Resolve each market's actual Deriv symbol using active_symbols; do not guess symbol IDs.
- Audit data coverage, OHLC validity, continuity, duplicates, and actual first/last timestamps before backtesting.
- Use confirmed pivots only after the right-hand confirmation candles close. Signal on a completed candle; enter at the next candle open.
- Test BUY and SELL independently for every strategy family and market.
- Pre-register a small number of definitions and thresholds. Do not optimise repeatedly on the final holdout.
- Use chronological training, validation, and untouched holdout / walk-forward folds.
- Report sample count, wins/losses, win rate, expectancy after 0.05R costs, drawdown, MAE/MFE, holding time, ambiguous same-candle exits, timeouts, and fold consistency.
- Qualification gate: >=50 resolved out-of-sample trades, >=50% win rate, positive expectancy after costs, and no single fold dominating positive results. A result failing any gate remains exploratory.
- Deduplicate overlapping triggers and compare against a baseline on identical candles.

## Rollout stages
1. Data and symbol coverage audit for all six markets on M15.
2. Implement and unit-test each strategy definition independently.
3. Run chronological historical replay per market and direction.
4. Validate promising candidates on untouched folds; publish a consolidated comparison.
5. Only after review, decide whether any candidate merits a separate forward-demo proposal. No automatic promotion.

## Operational boundary
Historical research only. No forward testing, Telegram messages, subscriptions, production scanner edits, production routing changes, or orders. Existing scanner and live configuration remain untouched.

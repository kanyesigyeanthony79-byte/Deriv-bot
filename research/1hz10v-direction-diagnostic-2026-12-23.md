# 1HZ10V Direction Diagnostic — 2026-12-23

## Scope and safety

This is a research diagnostic of the existing M15 EMA20-extension forward journal at `research/one-market-forward/state.json`. It does not change production signal routing, Telegram delivery, strategy configuration, or broker execution. All observed records are demo/manual research observations.

Journal snapshot: updated 2026-12-22T11:50:21.223Z; 36 candidates; 14 eligible; 22 filtered; 4 TP1; 6 SL; 4 timeouts; 10 decisive outcomes; overall decisive win rate 40%; mean R -0.0368.

## Direction split

| Direction | Candidates | Eligible | TP1 | SL | Timeout | Decisive win rate | Mean R per eligible trade |
|---|---:|---:|---:|---:|---:|---:|---:|
| BUY | 16 | 7 | 2 | 1 | 4 | 66.7% (2/3) | +0.355 |
| SELL | 20 | 7 | 2 | 5 | 0 | 28.6% (2/7) | -0.429 |

The BUY percentage has a very small decisive denominator and must not be treated as a stable estimate. The SELL result is a clear weakness in this small sample, but is not sufficient by itself to establish a durable edge or justify a production change.

All 14 eligible records in this snapshot show Telegram delivery as sent. The issue here is strategy outcome quality, not delivery failure.

## SELL outcome observations

The seven eligible SELL trades were:
- 2026-12-10 03:00 UTC: SL, extension 1.6437 ATR.
- 2026-12-10 22:15 UTC: SL, extension 1.3959 ATR.
- 2026-12-12 14:00 UTC: SL, extension 1.3072 ATR.
- 2026-12-12 21:30 UTC: SL, extension 2.4986 ATR.
- 2026-12-17 22:00 UTC: TP1, extension 1.6158 ATR.
- 2026-12-21 04:45 UTC: SL, extension 1.5722 ATR.
- 2026-12-21 21:45 UTC: TP1, extension 2.1289 ATR.

The existing extension threshold alone does not separate winners from losers: a high-extension SELL lost at 2.4986 ATR, while a winner occurred at 2.1289 ATR. Raising the extension threshold alone is therefore not supported by these observations.

## Research decision

1. Keep the existing production configuration unchanged.
2. Do not permanently disable SELL from this sample alone. If a temporary production safety restriction is considered, obtain explicit approval first and retain the existing signal journal for comparison.
3. Build an isolated shadow experiment for 1HZ10V SELL entries only, with the baseline as control.
4. Test additional confirmation features independently before combining them:
   - M15 close/rejection confirmation in the SELL direction at entry;
   - short-term EMA slope / market structure alignment;
   - a completed-candle momentum or bearish body-strength requirement;
   - higher-timeframe trend alignment as a separate feature.
5. Use chronological, out-of-sample evaluation. Report each variant's candidate count, eligible count, TP1, SL, timeout, ambiguous outcomes, win rate on decisive outcomes, mean R across all eligible trades, and signal frequency.
6. Do not select a variant based on win rate alone. Require positive mean R, enough resolved observations, no material data-quality issues, and a predeclared minimum sample before any promotion review.
7. Keep BUY and SELL results separate. A SELL improvement must not alter BUY behavior.

## Data limitation

The current one-market state journal stores candidate metadata and outcomes, not the complete underlying M15 candle sequence for every candidate. It is not sufficient to reconstruct arbitrary new candle-confirmation rules honestly. The next implementation step must collect/persist completed M15 candles (or use an independently verified candle archive) and run the alternative SELL rules in shadow mode. Do not infer missing candles from trade outcomes.

## Conclusion

The strongest current conclusion is a direction imbalance: 1HZ10V SELL is materially weaker than BUY under the same baseline. The evidence supports an isolated SELL research track, not a live rule change.

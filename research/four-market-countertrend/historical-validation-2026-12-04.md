# Four-market historical exit validation — 4 December 2026

## Scope and data

Recovered the completed 60-day M15 candle artifact from GitHub Actions artifact `15840418717`. Each market supplied **5,760/5,760 candles** with no missing intervals (5 October 2026 12:30 UTC through 4 December 2026 12:15 UTC).

Markets: JD75, 1HZ10V, 1HZ75V and R_100. R_75 is included as the reference.

The frozen R75 Definition-B entry was retained: three completed M15 candles net against the eventual direction; the next completed candle closes beyond the full three-candle range; enter at the following M15 open; ATR(14) measured at confirmation. Candidate observations were de-overlapped by retaining one candidate and skipping the following 24 M15 candles.

## Primary short-horizon test

Common exit model: **1 ATR stop, 1 ATR target, maximum three M15 candles**. If stop and target are both inside the same candle, count the outcome as a stop. If neither is touched, close at the third candle close and mark that return to market.

| Market | Candidates | TP | SL (incl. ambiguous) | Timeout | Win rate* | Mean R |
|---|---:|---:|---:|---:|---:|---:|
| JD75 | 148 | 57 | 56 | 35 | 50.44% | +0.002R |
| 1HZ10V | 146 | 65 | 46 | 35 | 58.56% | +0.120R |
| 1HZ75V | 151 | 57 | 50 | 44 | 53.27% | +0.011R |
| R_100 | 156 | 53 | 54 | 49 | 49.53% | -0.017R |
| R_75 | 151 | 39 | 62 | 50 | 38.61% | -0.135R |

*Win rate = TP / (TP + SL); timeouts are excluded from that binary win-rate denominator and shown separately. Mean R includes timeouts marked to the third candle close.*

### First 30 days versus latest 30 days

| Market | First 30d win rate / mean R | Latest 30d win rate / mean R |
|---|---:|---:|
| JD75 | 49.15% / +0.001R (n=72) | 51.85% / +0.003R (n=76) |
| 1HZ10V | 56.25% / +0.106R (n=75) | 61.70% / +0.136R (n=71) |
| 1HZ75V | 52.63% / +0.005R (n=75) | 54.00% / +0.017R (n=76) |
| R_100 | 45.83% / -0.094R (n=79) | 52.54% / +0.063R (n=77) |
| R_75 | 40.91% / -0.090R (n=74) | 36.84% / -0.177R (n=77) |

## EMA20 extension subgroup (>1.25 ATR)

This is an exploratory filter, evaluated on the same short-horizon exits:

| Market | Candidates | TP | SL | Timeout | Win rate* | Mean R |
|---|---:|---:|---:|---:|---:|---:|
| JD75 | 53 | 20 | 15 | 18 | 57.14% | +0.093R |
| 1HZ10V | 45 | 23 | 11 | 11 | 67.65% | +0.267R |
| 1HZ75V | 45 | 15 | 17 | 13 | 46.88% | -0.076R |
| R_100 | 47 | 21 | 14 | 12 | 60.00% | +0.165R |
| R_75 | 44 | 12 | 18 | 14 | 40.00% | -0.101R |

*Same win-rate definition: TP / (TP + SL), excluding timeouts.*

For 1HZ10V, the extension subgroup produced:
- First 30 days: 14 TP, 6 SL, 6 timeouts; **70.00%** win rate among resolved TP/SL outcomes; **+0.291R** mean including timeout marks.
- Latest 30 days: 9 TP, 5 SL, 5 timeouts; **64.29%** win rate among resolved outcomes; **+0.233R** mean including timeout marks.
- Combined: 23 TP, 11 SL, 11 timeouts across 45 candidates; **67.65%** win rate among resolved outcomes; **+0.267R** mean.

This is the strongest short-horizon candidate in the comparison. The sample is still small (34 resolved outcomes in the extension subgroup), and the filter was identified after examining this dataset.

## R75-style exit comparison

Common exit model: 1.5 ATR stop, TP1 at 2 ATR, TP2 at 4 ATR, maximum 24 M15 candles. TP1 is recorded as a hit only; no partial profit is assumed. Timeout positions are marked to the 24th candle close.

| Market | n | TP1 hit | TP2 | SL before TP1 | SL after TP1 | Timeout | TP2 / all candidates |
|---|---:|---:|---:|---:|---:|---:|---:|
| JD75 | 148 | 69 | 36 | 77 | 12 | 23 | 24.32% |
| 1HZ10V | 146 | 68 | 32 | 76 | 13 | 25 | 21.92% |
| 1HZ75V | 151 | 64 | 30 | 82 | 6 | 33 | 19.87% |
| R_100 | 156 | 68 | 29 | 85 | 11 | 31 | 18.59% |
| R_75 | 151 | 64 | 24 | 84 | 10 | 33 | 15.89% |

## Decision

1. **1HZ10V — strongest candidate for a restricted forward paper test**, using only the frozen subgroup condition (EMA20 extension >1.25 ATR), 1 ATR stop, 1 ATR target and three M15 candles maximum. It is the only market with a clear positive short-horizon result across both halves in this filtered subgroup.
2. **JD75 — do not promote yet.** The full sample is essentially flat (+0.002R). The extension subgroup is positive, but directional results differ and the sample is small.
3. **1HZ75V — do not promote.** Full-sample mean is almost flat (+0.011R); extension subgroup is negative (-0.076R).
4. **R_100 — do not promote yet.** Full-sample mean is slightly negative (-0.017R) and the first/latest halves change sign. Its extension subgroup is positive but performance is much stronger in the latest half.
5. **R_75 reference** was negative under the short-horizon 1:1 model (-0.135R), which reinforces that the transfer results should be judged market by market.

## Limitations and next gate

- This is a historical OHLC simulation, not broker execution. Spread, slippage, latency and execution costs are not included.
- Intrabar order cannot be known from M15 OHLC. Same-candle stop/target collisions were conservatively treated as stop-loss.
- Timeout trades are not forced into the loss bucket for win-rate calculation; they are reported separately and included in mean R at their closing price.
- The 1HZ10V >1.25 ATR filter was selected after inspecting the same historical sample. The split-half results are stability checks, not a pristine out-of-sample test.
- Therefore this does **not** justify live trading or broker execution. It supports only a tightly isolated, research-only forward paper test for 1HZ10V, if approved. Keep JD75, 1HZ75V and R_100 out of forward collection for now.

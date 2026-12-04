# R75 Definition-B transfer study — 4 December 2026

## Scope and data quality

A matched historical test was run for JD75, 1HZ10V, 1HZ75V and R_100, with R_75 included as a reference benchmark. The window covers 60 days, 5 October 2026 12:30 UTC through 4 December 2026 12:15 UTC. Each market supplied 5,760 of 5,760 expected M15 candles with no missing intervals.

The exact frozen setup was applied to all five markets:

1. Three completed M15 candles show net movement against the eventual direction.
2. A later completed M15 candle closes beyond the full three-candle range.
3. Entry reference is the next M15 candle open.
4. ATR(14) is measured at confirmation.
5. Outcome is whether favourable excursion reaches 4 ATR within the next 24 M15 candles.
6. EMA20 extension at entry (≤1.25 ATR) is recorded as a label only, not used to filter signals.

To reduce overlapping outcome windows, the primary comparison retains one candidate and then skips 25 M15 bars before accepting the next candidate. The raw candidate counts are also preserved in the JSON artifact.

## Main results

| Market | Raw confirmed candidates | Non-overlap candidates | 4-ATR excursions | Rate |
|---|---:|---:|---:|---:|
| JD75 | 383 | 148 | 46 | 31.08% |
| 1HZ10V | 344 | 146 | 37 | 25.34% |
| 1HZ75V | 359 | 151 | 32 | 21.19% |
| R_100 | 363 | 156 | 32 | 20.51% |
| R_75 reference | 361 | 151 | 29 | 19.21% |

**Important:** these percentages are 4-ATR favourable-excursion rates, not trading win rates. No stop-loss, take-profit sequence, slippage, spread, or execution model was simulated.

## Short-horizon check

Number of non-overlapping candidates reaching the indicated favourable excursion within the first three M15 candles:

| Market | ≥1 ATR | ≥1.5 ATR | ≥2 ATR | ≥3 ATR | ≥4 ATR |
|---|---:|---:|---:|---:|---:|
| JD75 (n=148) | 59 (39.9%) | 29 (19.6%) | 17 (11.5%) | 3 (2.0%) | 2 (1.4%) |
| 1HZ10V (n=146) | 67 (45.9%) | 26 (17.8%) | 8 (5.5%) | 0 | 0 |
| 1HZ75V (n=151) | 58 (38.4%) | 25 (16.6%) | 11 (7.3%) | 0 | 0 |
| R_100 (n=156) | 53 (34.0%) | 32 (20.5%) | 16 (10.3%) | 2 (1.3%) | 0 |
| R_75 reference (n=151) | 44 (29.1%) | 25 (16.6%) | 8 (5.3%) | 2 (1.3%) | 0 |

Median three-candle MFE remained below 1 ATR for every market (JD75 0.77, 1HZ10V 0.89, 1HZ75V 0.67, R_100 0.70, R_75 0.70). This does not support the expectation of frequent large moves within three M15 candles.

## Stability: first 30 days vs latest 30 days

4-ATR excursion rates over the 24-candle horizon:

| Market | First 30 days | Latest 30 days |
|---|---:|---:|
| JD75 | 23/72 (31.9%) | 23/76 (30.3%) |
| 1HZ10V | 16/75 (21.3%) | 21/71 (29.6%) |
| 1HZ75V | 17/75 (22.7%) | 15/76 (19.7%) |
| R_100 | 7/79 (8.9%) | 25/77 (32.5%) |
| R_75 reference | 14/74 (18.9%) | 15/77 (19.5%) |

JD75 was the most consistent of the four transfer markets across the two halves. R_100 changed materially between halves, so its full-window result is not stable evidence.

## EMA20 extension label comparison

4-ATR excursion rates among the non-overlapping candidates:

| Market | Extension ≤1.25 ATR | Extension >1.25 ATR |
|---|---:|---:|
| JD75 | 23/95 (24.2%) | 23/53 (43.4%) |
| 1HZ10V | 23/101 (22.8%) | 14/45 (31.1%) |
| 1HZ75V | 25/106 (23.6%) | 7/45 (15.6%) |
| R_100 | 23/109 (21.1%) | 9/47 (19.1%) |
| R_75 reference | 21/107 (19.6%) | 8/44 (18.2%) |

The extension label behaves differently by market. It should not be promoted to a universal filter. In particular, the >1.25 ATR group did better on JD75 and 1HZ10V in this sample; that is a research observation, not permission to change the production filter.

## Secondary short-horizon exit-model probe (exploratory)

Because the project objective favours short moves, a separate first-touch probe was run from the same candles and confirmed candidates. This was not part of the frozen 4-ATR test and is not a live strategy result.

Assumptions: target = 1 ATR, stop = 1 ATR, maximum hold = 3 M15 candles. The first threshold touched exits the candidate. If both target and stop are inside the same candle's range, the result is conservatively counted as a stop. If neither is touched, the candidate is marked to the close of the third candle. R is calculated against the 1-ATR stop distance. No spread, slippage or execution delay is included.

| Market | All candidates n | Mean R | Extension >1.25 ATR n | Mean R in extension group |
|---|---:|---:|---:|---:|
| JD75 | 148 | +0.002R | 53 | +0.093R |
| 1HZ10V | 146 | +0.120R | 45 | +0.267R |
| 1HZ75V | 151 | +0.011R | 45 | -0.076R |
| R_100 | 156 | -0.017R | 47 | +0.165R |
| R_75 reference | 151 | -0.135R | 44 | -0.101R |

For 1HZ10V, the >1.25-ATR extension subgroup had +0.291R over the first 30 days (26 candidates) and +0.232R over the latest 30 days (19 candidates). BUY and SELL subgroups were positive in both halves, but each directional cell is small. This is the clearest short-horizon research candidate in this comparison, not proof of an edge: the exit model was selected after inspecting the sample, the sample is limited, and costs are not included.

**Next research decision:** freeze a dedicated 1HZ10V paper-only variant with the >1.25-ATR extension condition and 1-ATR target / 1-ATR stop / 3-candle maximum hold, then test it forward without changing the R75 or R10 routes. Do not promote it to production or broker execution based on this backtest.

## Decision

- **JD75:** strongest transfer candidate, but not ready for Telegram. It has the best 24-bar 4-ATR rate and similar results in both halves, while only 11.5% reached 2 ATR within three candles.
- **1HZ10V:** second candidate for further research; short-horizon expansion remains modest and direction split is asymmetric (BUY 31.0%, SELL 20.0% for 4-ATR/24).
- **1HZ75V:** do not promote yet; weakest overall 4-ATR rate and modest short-horizon excursions.
- **R_100:** do not promote yet; the first/second-half shift is too large to treat the full-window rate as stable.
- **R_75:** matched benchmark was 19.21% for this exact confirmed-candidate definition. This is not the same statistic as the separate event study that found most realised macro-moves had a three-candle countertrend precursor. The two studies ask different questions (candidate precision vs macro-event precursor coverage).

No market is enabled for Telegram by this study. The R75 dedicated route and the separate R10 forward test remain untouched. No scanner, Worker, broker or MT5 execution routing was changed.

## Reproducibility

The successful GitHub Actions run is `47336531555`; its artifact contains the complete M15 candles and machine-readable report for all five markets. The artifact is retained for 30 days. The workflow and unit tests are in this research branch and PR #240.


# R75 M15 Countertrend Expansion — Forward Shadow Test

- Strategy ID: `R75_M15_COUNTERTREND_EXPANSION_V1`
- Market/timeframe: Deriv Volatility 75 Index, completed M15 candles only.
- Mode: research/Telegram observation only. No MT5 or broker execution.

## Frozen operational definition (B)

1. The three immediately preceding completed M15 candles have net movement against the eventual direction (third close versus first open).
2. The next completed M15 candle closes beyond the full three-candle high (BUY) or low (SELL).
3. Reference entry is the next M15 candle open. A forming candle is used only to obtain that open after the preceding candle has closed.
4. Record distance from EMA20 in ATR units and classify <= 1.25 ATR as pass. This is a comparison label, not a signal gate: both pass and fail cases are retained.
5. Track maximum favourable/adverse excursion over the next 24 completed M15 candles. A macro outcome is >= 4 ATR favourable excursion within that window.

## Important limitations

This is a new, explicit operational definition B. The original 60-day aggregate result did not provide candle-level records, so this implementation must not be represented as an exact reproduction of the reported 95.2% association. The 4-ATR outcome is a forward event label, not a profitability or win-rate measure. No costs, stop-loss, target fill ordering, slippage, or executable trade rules are modeled.

## Data and delivery

The dedicated journal is `r75_m15_countertrend_forward_journal.json`. Every detected confirmed candidate is retained, including EMA20 extension failures. Delivery status is tracked separately. Outcome evaluation requires 24 subsequent completed M15 candles. A missing candle sequence must not be interpolated.

# Historical research run

This file exists to trigger the isolated five-market historical-only GitHub Actions workflow after the symbol-discovery and risk-metric diagnostics update.

Scope:
- Historical Deriv candles only.
- No forward testing, subscriptions, Telegram alerts, orders, or production writes.
- Inspect VolSwitch High Vol symbol candidates returned by active_symbols.
- Report training/holdout win rate, expectancy, maximum drawdown, and longest losing streak.

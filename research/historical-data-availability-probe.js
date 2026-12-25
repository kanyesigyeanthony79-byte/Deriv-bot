"use strict";

// Historical availability probe for the six selected Deriv markets.
// Historical requests only: no subscriptions, Telegram, orders, or production writes.
const fs = require("node:fs");
const path = require("node:path");
const { connect } = require("../m15_expansion_backtest");

const TARGETS = [
  ["R_10", "Volatility 10 Index"], ["R_25", "Volatility 25 Index"],
  ["R_50", "Volatility 50 Index"], ["R_75", "Volatility 75 Index"],
  ["JD100", "Jump 100 Index"], ["JD50", "Jump 50 Index"]
];
const TIMEFRAMES = [[3600, "H1"], [14400, "H4"], [86400, "D1"]];
const WINDOWS = [[180, "control_180d"], [400, "older_400d"]];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

async function main() {
  const client = await connect();
  const report = {
    generatedAt: new Date().toISOString(),
    mode: "historical_data_availability_probe_only",
    safety: { historicalRequestsOnly: true, subscriptions: false, telegram: false, execution: false, productionMutation: false },
    method: "Five-candle point probes at 180 and 400 days before run time for each selected market and timeframe.",
    results: []
  };
  try {
    const active = await client.ask({ active_symbols: "full" });
    if (active.error) throw new Error(active.error.message || "active_symbols failed");
    const symbols = active.active_symbols || [];
    const now = Math.floor(Date.now() / 1000);
    let lastRequestAt = 0;

    for (const [marketId, marketName] of TARGETS) {
      const row = symbols.find(item =>
        normalize(item.underlying_symbol_name || item.display_name) === normalize(marketName)
      );
      const symbol = row && (row.underlying_symbol || row.symbol);
      if (!symbol) {
        report.results.push({ marketId, marketName, status: "symbol_not_found" });
        continue;
      }
      for (const [granularity, timeframe] of TIMEFRAMES) {
        for (const [ageDays, windowLabel] of WINDOWS) {
          const wait = 5000 - (Date.now() - lastRequestAt);
          if (wait > 0) await sleep(wait);
          const requestedEnd = now - ageDays * 86400;
          const item = { marketId, marketName, symbol, timeframe, granularity, ageDays, windowLabel, requestedEnd };
          try {
            lastRequestAt = Date.now();
            const reply = await client.ask({
              ticks_history: symbol, end: String(requestedEnd), count: 5,
              adjust_start_time: 1, granularity, style: "candles"
            });
            if (reply.error) {
              item.status = "api_error";
              item.error = reply.error.message || String(reply.error.code || "unknown API error");
            } else {
              const candles = (reply.candles || []).map(c => ({
                epoch: Number(c.epoch), open: Number(c.open), high: Number(c.high),
                low: Number(c.low), close: Number(c.close)
              })).filter(c => Object.values(c).every(Number.isFinite)).sort((a, b) => a.epoch - b.epoch);
              item.status = candles.length ? "candles_returned" : "empty_response";
              item.candleCount = candles.length;
              item.firstEpoch = candles[0]?.epoch ?? null;
              item.lastEpoch = candles.at(-1)?.epoch ?? null;
              item.lastCandleLagSeconds = item.lastEpoch == null ? null : requestedEnd - item.lastEpoch;
              item.echoRequest = reply.echo_req || null;
            }
          } catch (error) {
            item.status = "request_failed";
            item.error = error.message || String(error);
          }
          report.results.push(item);
          console.log(JSON.stringify({ event: "history_probe_result", marketId, timeframe, windowLabel, status: item.status, candleCount: item.candleCount ?? 0 }));
        }
      }
    }
  } finally {
    client.close();
  }
  const output = process.env.OUTPUT || path.join(__dirname, "../artifacts/historical_data_availability_probe.json");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ event: "historical_data_availability_probe_complete", output, probes: report.results.length }));
}

if (require.main === module) main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

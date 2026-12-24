"use strict";
// Historical data boundary diagnostic only. No strategies, alerts, orders or production writes.
const { connect } = require("./m15_expansion_backtest");
const fs = require("node:fs");
const path = require("node:path");
const { getDataDir } = require("./scanner_data_dir");

const TF = 3600;
const DAY = 86400;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const now = Math.floor(Date.now() / 1000);
  const client = await connect();
  const report = {
    generatedAt: new Date().toISOString(),
    mode: "historical_data_boundary_probe_only",
    timeframe: "H1",
    requestMethod: "explicit start + end + granularity; no count; no adjust_start_time",
    safety: {
      historicalOnly: true,
      strategyEvaluation: false,
      forwardTesting: false,
      telegram: false,
      orderExecution: false,
      productionMutation: false
    },
    markets: {}
  };

  try {
    const active = await client.ask({ active_symbols: "full" });
    if (active.error) throw new Error(active.error.message || "active_symbols failed");
    const symbols = active.active_symbols || [];

    for (const [key, name] of [["JD75", "Jump 75 Index"], ["JD100", "Jump 100 Index"]]) {
      const symbolRow = symbols.find(row =>
        (row.underlying_symbol || row.symbol) === key &&
        String(row.underlying_symbol_name || row.display_name || "").toLowerCase().includes(key === "JD75" ? "jump 75" : "jump 100")
      );
      if (!symbolRow) {
        report.markets[key] = { status: "symbol_not_found" };
        continue;
      }

      const symbol = symbolRow.underlying_symbol || symbolRow.symbol;
      const probes = [
        { id: "older_than_2y", start: now - 730 * DAY, end: now - 723 * DAY },
        { id: "older_than_1y", start: now - 400 * DAY, end: now - 393 * DAY },
        { id: "recent_control", start: now - 7 * DAY, end: now }
      ];
      const results = [];

      for (const probe of probes) {
        const reply = await client.ask({
          ticks_history: symbol,
          start: String(probe.start),
          end: String(probe.end),
          granularity: TF,
          style: "candles"
        });
        const candles = (reply.candles || []).map(c => ({
          epoch: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close)
        })).filter(c =>
          Number.isFinite(c.epoch) &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close)
        ).sort((a, b) => a.epoch - b.epoch);

        results.push({
          id: probe.id,
          requestedStartEpoch: probe.start,
          requestedEndEpoch: probe.end,
          requestedStart: new Date(probe.start * 1000).toISOString(),
          requestedEnd: new Date(probe.end * 1000).toISOString(),
          error: reply.error ? {
            code: reply.error.code || null,
            message: reply.error.message || "Unknown Deriv error"
          } : null,
          returnedCandles: candles.length,
          firstReturnedEpoch: candles[0]?.epoch ?? null,
          lastReturnedEpoch: candles.at(-1)?.epoch ?? null,
          firstReturnedAt: candles[0] ? new Date(candles[0].epoch * 1000).toISOString() : null,
          lastReturnedAt: candles.at(-1) ? new Date(candles.at(-1).epoch * 1000).toISOString() : null,
          echoRequest: reply.echo_req || null
        });
        await sleep(5000);
      }

      report.markets[key] = {
        status: "probed",
        symbol,
        displayName: symbolRow.underlying_symbol_name || symbolRow.display_name || name,
        probes: results
      };
    }
  } finally {
    client.close();
  }

  const output = process.env.OUTPUT || path.join(getDataDir(), "jd75_jd100_history_boundary_probe.json");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    event: "history_boundary_probe_complete",
    output,
    markets: Object.fromEntries(Object.entries(report.markets).map(([key, value]) => [
      key,
      {
        status: value.status,
        symbol: value.symbol || null,
        probes: (value.probes || []).map(p => ({
          id: p.id,
          returnedCandles: p.returnedCandles,
          firstReturnedAt: p.firstReturnedAt,
          lastReturnedAt: p.lastReturnedAt,
          error: p.error
        }))
      }
    ]))
  }, null, 2));
}

main().catch(error => {
  console.error(JSON.stringify({ event: "history_boundary_probe_failed", error: error.message }));
  process.exitCode = 1;
});

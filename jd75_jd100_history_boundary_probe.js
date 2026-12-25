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
    requestMethod: "Compare explicit start/end with count=1000 against the same request with adjust_start_time=1 across five dated windows.",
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
        // Probe immediately around the oldest boundary found by the collector.
        { id: "two_year_boundary_2024", start: Date.UTC(2024, 11, 24) / 1000, end: Date.UTC(2024, 11, 31) / 1000 },
        { id: "mid_2025", start: Date.UTC(2025, 5, 1) / 1000, end: Date.UTC(2025, 5, 8) / 1000 },
        { id: "late_2025", start: Date.UTC(2025, 11, 24) / 1000, end: Date.UTC(2025, 11, 31) / 1000 },
        { id: "mid_2026", start: Date.UTC(2026, 5, 1) / 1000, end: Date.UTC(2026, 5, 8) / 1000 },
        { id: "recent_control", start: now - 7 * DAY, end: now }
      ];
      const results = [];

      for (const probe of probes) {
        for (const mode of ["strict_window", "adjust_start_time"]) {
          await sleep(5000);
          const payload = {
            ticks_history: symbol,
            start: probe.start,
            end: String(probe.end),
            count: 1000,
            granularity: TF,
            style: "candles"
          };
          if (mode === "adjust_start_time") payload.adjust_start_time = 1;
          const reply = await client.ask(payload);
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
          const inWindow = candles.filter(c => c.epoch >= probe.start && c.epoch < probe.end);
          results.push({
            id: probe.id,
            mode,
            requestedStartEpoch: probe.start,
            requestedEndEpoch: probe.end,
            requestedStart: new Date(probe.start * 1000).toISOString(),
            requestedEnd: new Date(probe.end * 1000).toISOString(),
            error: reply.error ? {
              code: reply.error.code || null,
              message: reply.error.message || "Unknown Deriv error"
            } : null,
            returnedCandles: candles.length,
            inWindowCandles: inWindow.length,
            outOfWindowCandles: candles.length - inWindow.length,
            firstReturnedEpoch: candles[0]?.epoch ?? null,
            lastReturnedEpoch: candles.at(-1)?.epoch ?? null,
            firstReturnedAt: candles[0] ? new Date(candles[0].epoch * 1000).toISOString() : null,
            lastReturnedAt: candles.at(-1) ? new Date(candles.at(-1).epoch * 1000).toISOString() : null,
            echoRequest: reply.echo_req || null
          });
        }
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

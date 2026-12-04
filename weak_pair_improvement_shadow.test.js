"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildReport, pairDirectionKey, SCENARIOS } = require("./weak_pair_improvement_shadow");

test("Tier B/C records are selected by normalized pair-direction", () => {
  assert.equal(pairDirectionKey({ marketId: "R_25", direction: "sell" }), "R_25 / SELL");
  const report = buildReport({ signals: [
    { marketId: "R_25", direction: "BUY", status: "sent", finalOutcome: "TP2", metrics: { extensionAtr: 1.0 } },
    { marketId: "R_25", direction: "SELL", status: "sent", finalOutcome: "SL", metrics: { extensionAtr: 1.0 } },
    { marketId: "frxXAUUSD", direction: "SELL", status: "sent", finalOutcome: "SL", metrics: { extensionAtr: 1.0 } }
  ] }, "2026-12-04T00:00:00.000Z");
  assert.equal(report.source.signals, 2);
});

test("extension proxy reports avoided losses and removed wins without mutation", () => {
  const journal = { signals: [
    { marketId: "BOOM500", direction: "SELL", status: "sent", finalOutcome: "SL", metrics: { extensionAtr: 1.8, bodyRatio: 0.5, emaSeparationAtr: 1.0, emaSlopeAtr: 0.3 } },
    { marketId: "BOOM500", direction: "SELL", status: "sent", finalOutcome: "TP2", metrics: { extensionAtr: 1.1, bodyRatio: 0.5, emaSeparationAtr: 1.0, emaSlopeAtr: 0.3 } },
    { marketId: "BOOM500", direction: "SELL", status: "sent", finalOutcome: "SL_AFTER_TP1", metrics: { extensionAtr: 1.6, bodyRatio: 0.5, emaSeparationAtr: 1.0, emaSlopeAtr: 0.3 } }
  ] };
  const before = JSON.stringify(journal);
  const report = buildReport(journal, "2026-12-04T00:00:00.000Z");
  const scenario = report.scenarios.find(row => row.id === "PULLBACK_EXTENSION_1P25");
  assert.equal(scenario.lossesAvoided, 2);
  assert.equal(scenario.winsRemoved, 0);
  assert.equal(scenario.signalsRemoved, 2);
  assert.equal(report.shadowOnly, true);
  assert.equal(report.liveRoutingChanged, false);
  assert.equal(JSON.stringify(journal), before);
});

test("scenario catalog keeps higher-timeframe confirmation explicitly unavailable", () => {
  assert.equal(SCENARIOS.some(scenario => scenario.id === "STRONG_TREND_PROXY"), true);
  const report = buildReport({ signals: [] });
  assert.match(report.methodology.warning, /does not contain historical H1\/H4 confirmation fields/);
});

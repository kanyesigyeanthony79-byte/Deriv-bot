"use strict";

const fs = require("node:fs");
const path = require("node:path");

const TIER_B = Object.freeze([
  "BOOM500 / BUY", "R_50 / SELL", "BOOM100 / BUY", "R_75 / BUY",
  "R_10 / BUY", "R_25 / BUY"
]);
const TIER_C = Object.freeze([
  "R_10 / SELL", "RB200 / SELL", "CRASH100 / BUY", "JD25 / BUY",
  "BOOM500 / SELL", "R_25 / SELL", "JD100 / SELL", "CRASH500 / BUY",
  "CRASH500 / SELL", "JD100 / BUY", "JD25 / SELL"
]);
const TARGET_COHORTS = new Set([...TIER_B, ...TIER_C]);

function pairDirectionKey(record) {
  return `${String(record?.marketId || "").trim()} / ${String(record?.direction || "").trim().toUpperCase()}`;
}

function metric(record, name, fallback = null) {
  const value = Number(record?.metrics?.[name]);
  return Number.isFinite(value) ? value : fallback;
}

function outcomeStats(records) {
  const outcomes = { TP2: 0, SL: 0, SL_AFTER_TP1: 0, EXPIRED: 0, UNRESOLVED: 0, AMBIGUOUS: 0 };
  for (const record of records) {
    const outcome = String(record?.finalOutcome || "UNRESOLVED");
    if (Object.prototype.hasOwnProperty.call(outcomes, outcome)) outcomes[outcome] += 1;
    else outcomes.UNRESOLVED += 1;
  }
  const wins = outcomes.TP2;
  const losses = outcomes.SL + outcomes.SL_AFTER_TP1;
  const decisive = wins + losses;
  return {
    signals: records.length,
    wins,
    losses,
    expired: outcomes.EXPIRED,
    unresolved: outcomes.UNRESOLVED,
    ambiguous: outcomes.AMBIGUOUS,
    decisive,
    winRate: decisive ? Number((wins / decisive * 100).toFixed(1)) : null,
    outcomes
  };
}

const SCENARIOS = Object.freeze([
  {
    id: "BASELINE",
    description: "No additional filter",
    keep: () => true
  },
  {
    id: "PULLBACK_EXTENSION_1P25",
    description: "Keep only signals with extensionAtr <= 1.25; proxy for avoiding late entries",
    keep: record => metric(record, "extensionAtr", Infinity) <= 1.25
  },
  {
    id: "NO_IMPULSE_ENTRY_0P90",
    description: "Keep only signals with bodyRatio <= 0.90; proxy for avoiding impulse entries",
    keep: record => metric(record, "bodyRatio", Infinity) <= 0.90
  },
  {
    id: "STRONG_TREND_PROXY",
    description: "Keep only emaSeparationAtr >= 1.50 and abs(emaSlopeAtr) >= 0.50; signal-timeframe proxy, not HTF confirmation",
    keep: record => metric(record, "emaSeparationAtr", -Infinity) >= 1.50 && Math.abs(metric(record, "emaSlopeAtr", 0)) >= 0.50
  },
  {
    id: "COMBINED_PROXY",
    description: "Extension, body, separation and slope proxies combined; intentionally research-only",
    keep: record => metric(record, "extensionAtr", Infinity) <= 1.25 &&
      metric(record, "bodyRatio", Infinity) <= 0.90 &&
      metric(record, "emaSeparationAtr", -Infinity) >= 1.50 &&
      Math.abs(metric(record, "emaSlopeAtr", 0)) >= 0.50
  }
]);

function deliveredTierRecords(journal) {
  return Array.isArray(journal?.signals)
    ? journal.signals.filter(record => record && record.status === "sent" && TARGET_COHORTS.has(pairDirectionKey(record)))
    : [];
}

function evaluateScenario(records, scenario) {
  const kept = records.filter(scenario.keep);
  const removed = records.filter(record => !scenario.keep(record));
  return {
    id: scenario.id,
    description: scenario.description,
    kept: outcomeStats(kept),
    removed: outcomeStats(removed),
    lossesAvoided: removed.filter(record => ["SL", "SL_AFTER_TP1"].includes(record.finalOutcome)).length,
    winsRemoved: removed.filter(record => record.finalOutcome === "TP2").length,
    signalsRemoved: removed.length
  };
}

function buildReport(journal, generatedAt = new Date().toISOString()) {
  const records = deliveredTierRecords(journal);
  return {
    version: 1,
    generatedAt,
    shadowOnly: true,
    liveRoutingChanged: false,
    source: {
      population: "trade_journal.json records with status=sent in Tier B/C pair-direction cohorts",
      signals: records.length,
      firstSignalAt: records.length ? records.map(record => record.createdAt).sort()[0] : null,
      lastSignalAt: records.length ? records.map(record => record.createdAt).sort().at(-1) : null
    },
    tiers: { tierB: [...TIER_B], tierC: [...TIER_C] },
    methodology: {
      winRate: "TP2 / (TP2 + SL + SL_AFTER_TP1)",
      excludedFromWinRate: ["EXPIRED", "UNRESOLVED", "AMBIGUOUS"],
      warning: "These are retrospective signal-timeframe proxies. The journal does not contain historical H1/H4 confirmation fields, so no scenario here is a true higher-timeframe simulation.",
      holdout: "Not sealed; do not promote a scenario based on this report alone."
    },
    scenarios: SCENARIOS.map(scenario => evaluateScenario(records, scenario))
  };
}

function main() {
  const root = __dirname;
  const journal = JSON.parse(fs.readFileSync(path.join(root, "trade_journal.json"), "utf8"));
  const report = buildReport(journal);
  fs.writeFileSync(path.join(root, "weak_pair_improvement_shadow_report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    event: "weak_pair_improvement_shadow_report_built",
    shadowOnly: report.shadowOnly,
    liveRoutingChanged: report.liveRoutingChanged,
    scenarios: report.scenarios.map(scenario => ({
      id: scenario.id,
      kept: scenario.kept,
      lossesAvoided: scenario.lossesAvoided,
      winsRemoved: scenario.winsRemoved,
      signalsRemoved: scenario.signalsRemoved
    }))
  }, null, 2));
  return report;
}

if (require.main === module) main();

module.exports = { TIER_B, TIER_C, TARGET_COHORTS, SCENARIOS, pairDirectionKey, metric, outcomeStats, deliveredTierRecords, evaluateScenario, buildReport, main };

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const POLICY_VERSION = "PAIR_DIRECTION_SHADOW_V1";

// These are deliberately shadow-only exclusions. They do not alter scanning,
// Telegram delivery, broker routing, or any production gate.
const BLOCKED_PAIR_DIRECTIONS = Object.freeze([
  "BOOM100 / SELL",
  "R_75 / SELL",
  "frxXAUUSD / BUY",
  "R_50 / BUY",
  "RB100 / BUY"
]);

const WATCH_PAIR_DIRECTIONS = Object.freeze([
  "RB200 / BUY",
  "JD50 / BUY",
  "RB100 / SELL",
  "frxXAUUSD / SELL",
  "BOOM500 / BUY",
  "R_50 / SELL"
]);

const TERMINAL_OUTCOMES = new Set(["TP2", "SL", "SL_AFTER_TP1", "EXPIRED", "AMBIGUOUS"]);

function pairDirectionKey(record) {
  return `${String(record?.marketId || "").trim()} / ${String(record?.direction || "").trim().toUpperCase()}`;
}

function isBlocked(record, blocked = BLOCKED_PAIR_DIRECTIONS) {
  return new Set(blocked).has(pairDirectionKey(record));
}

function summarize(records) {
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
    resolved: decisive,
    expired: outcomes.EXPIRED,
    unresolved: outcomes.UNRESOLVED,
    ambiguous: outcomes.AMBIGUOUS,
    winRate: decisive ? Number((wins / decisive * 100).toFixed(1)) : null,
    outcomes
  };
}

function deliveredRecords(journal) {
  return Array.isArray(journal?.signals)
    ? journal.signals.filter(record => record && record.status === "sent")
    : [];
}

function compare(records, blocked = BLOCKED_PAIR_DIRECTIONS) {
  const blockedSet = new Set(blocked);
  const removed = records.filter(record => blockedSet.has(pairDirectionKey(record)));
  const kept = records.filter(record => !blockedSet.has(pairDirectionKey(record)));
  return {
    policy: blocked.length ? POLICY_VERSION : "NO_FILTER",
    blockedPairDirections: [...blocked],
    removedSignals: removed.length,
    retainedSignals: kept.length,
    baseline: summarize(records),
    candidate: summarize(kept)
  };
}

function buildReport(journal, generatedAt = new Date().toISOString()) {
  const delivered = deliveredRecords(journal);
  const comparison = compare(delivered);
  const deltas = {
    signals: comparison.candidate.signals - comparison.baseline.signals,
    wins: comparison.candidate.wins - comparison.baseline.wins,
    losses: comparison.candidate.losses - comparison.baseline.losses,
    resolved: comparison.candidate.resolved - comparison.baseline.resolved,
    winRatePoints: comparison.candidate.winRate === null || comparison.baseline.winRate === null
      ? null : Number((comparison.candidate.winRate - comparison.baseline.winRate).toFixed(1))
  };
  return {
    version: 1,
    generatedAt,
    policyVersion: POLICY_VERSION,
    shadowOnly: true,
    liveRoutingChanged: false,
    source: {
      population: "trade_journal.json records with status=sent",
      signalCount: delivered.length,
      firstSignalAt: delivered.length ? delivered.map(x => x.createdAt).sort()[0] : null,
      lastSignalAt: delivered.length ? delivered.map(x => x.createdAt).sort().at(-1) : null
    },
    methodology: {
      winRate: "TP2 / (TP2 + SL + SL_AFTER_TP1)",
      excludedFromWinRate: ["EXPIRED", "UNRESOLVED", "AMBIGUOUS"],
      warning: "Historical counterfactual only; it does not prove future performance and does not represent account P&L."
    },
    policy: {
      blockedPairDirections: [...BLOCKED_PAIR_DIRECTIONS],
      watchPairDirections: [...WATCH_PAIR_DIRECTIONS]
    },
    baseline: comparison.baseline,
    candidate: comparison.candidate,
    deltas
  };
}

function main() {
  const root = __dirname;
  const journal = JSON.parse(fs.readFileSync(path.join(root, "trade_journal.json"), "utf8"));
  const report = buildReport(journal);
  fs.writeFileSync(path.join(root, "pair_direction_policy_shadow_report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    event: "pair_direction_policy_shadow_report_built",
    policyVersion: report.policyVersion,
    shadowOnly: report.shadowOnly,
    liveRoutingChanged: report.liveRoutingChanged,
    baseline: report.baseline,
    candidate: report.candidate,
    deltas: report.deltas
  }, null, 2));
  return report;
}

if (require.main === module) main();

module.exports = {
  POLICY_VERSION,
  BLOCKED_PAIR_DIRECTIONS,
  WATCH_PAIR_DIRECTIONS,
  pairDirectionKey,
  isBlocked,
  summarize,
  deliveredRecords,
  compare,
  buildReport,
  main
};

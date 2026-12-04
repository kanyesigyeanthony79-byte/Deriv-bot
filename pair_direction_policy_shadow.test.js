"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  POLICY_VERSION,
  BLOCKED_PAIR_DIRECTIONS,
  pairDirectionKey,
  isBlocked,
  buildReport
} = require("./pair_direction_policy_shadow");

test("pair-direction keys normalize direction and identify only configured cohorts", () => {
  assert.equal(pairDirectionKey({ marketId: "R_75", direction: "sell" }), "R_75 / SELL");
  assert.equal(isBlocked({ marketId: "R_75", direction: "SELL" }), true);
  assert.equal(isBlocked({ marketId: "R_75", direction: "BUY" }), false);
});

test("shadow report removes blocked cohorts counterfactually and preserves the source journal", () => {
  const journal = { signals: [
    { marketId: "R_75", direction: "SELL", status: "sent", finalOutcome: "SL" },
    { marketId: "R_75", direction: "SELL", status: "sent", finalOutcome: "TP2" },
    { marketId: "R_50", direction: "SELL", status: "sent", finalOutcome: "TP2" },
    { marketId: "R_50", direction: "BUY", status: "sent", finalOutcome: "SL" },
    { marketId: "R_50", direction: "SELL", status: "suppressed", finalOutcome: "SL" }
  ] };
  const before = JSON.stringify(journal);
  const report = buildReport(journal, "2026-12-04T00:00:00.000Z");

  assert.equal(report.policyVersion, POLICY_VERSION);
  assert.equal(report.shadowOnly, true);
  assert.equal(report.liveRoutingChanged, false);
  assert.deepEqual(report.policy.blockedPairDirections, BLOCKED_PAIR_DIRECTIONS);
  assert.equal(report.source.signalCount, 4);
  assert.equal(report.baseline.signals, 4);
  assert.equal(report.candidate.signals, 1);
  assert.equal(report.baseline.wins, 2);
  assert.equal(report.candidate.wins, 1);
  assert.equal(report.baseline.losses, 2);
  assert.equal(report.candidate.losses, 0);
  assert.equal(JSON.stringify(journal), before);
});

test("empty and unresolved populations fail closed without inventing a rate", () => {
  const report = buildReport({ signals: [
    { marketId: "R_50", direction: "SELL", status: "sent", finalOutcome: null },
    { marketId: "R_50", direction: "BUY", status: "suppressed", finalOutcome: "TP2" }
  ] });
  assert.equal(report.baseline.signals, 1);
  assert.equal(report.baseline.winRate, null);
  assert.equal(report.candidate.signals, 1);
  assert.equal(report.candidate.winRate, null);
});

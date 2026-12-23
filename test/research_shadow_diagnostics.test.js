"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { MARKETS, toAlert, createDeliveryPayload, isGenericResearchDeliveryEligible } = require("../research_shadow_telegram_collector");

test("research diagnostics cover the 15 active shadow markets and exclude retired 1HZ75V and 1HZ10V", () => {
  assert.equal(MARKETS.length, 15);
  assert.equal(MARKETS.some(([id]) => id === "1HZ10V"), false);
  assert.equal(MARKETS.some(([id]) => id === "1HZ75V"), false);
  assert.ok(MARKETS.some(([id]) => id === "RB100"));
  assert.ok(MARKETS.some(([id]) => id === "RB200"));
});

test("research alert validation records an explicit rejection reason", () => {
  const market = { timeframes: {} };
  const result = toAlert({
    signalId: "R_25-test-invalid",
    marketId: "R_25",
    market: "Volatility 25 Index",
    direction: "BUY",
    entry: 100,
    stopLoss: 99,
    tp2: 98,
    entryTimeframe: "M1"
  }, "TEST_STRATEGY", market, false);
  assert.equal(result, null);
  assert.deepEqual(market.candidateDecisions, [{
    signalId: "R_25-test-invalid",
    strategyId: "TEST_STRATEGY",
    decision: "rejected",
    reason: "invalid_signal_levels_or_direction"
  }]);
});

test("valid research alerts remain explicitly shadow-only", () => {
  const market = { timeframes: {} };
  const alert = toAlert({
    signalId: "R_25-test-valid",
    marketId: "R_25",
    market: "Volatility 25 Index",
    direction: "SELL",
    entry: 100,
    stopLoss: 101,
    tp2: 98,
    setupTimeframe: "M5",
    entryTimeframe: "M1",
    confirmationTimeframe: "M1"
  }, "TEST_STRATEGY", market, false);
  assert.equal(alert.status, "SHADOW");
  assert.equal(alert.paper, true);
  assert.equal(alert.live, false);
  assert.equal(alert.marketId, "R_25");
  assert.equal(alert.tp1, 98.5);
  assert.deepEqual({ decision: market.candidateDecisions[0].decision, regimeFilterApplied: market.candidateDecisions[0].regimeFilterApplied }, {
    decision: "accepted", regimeFilterApplied: false
  });
});

test("RB100 and BOOM100 use monitored live-alert pilot labels without enabling execution", () => {
  for (const marketId of ["RB100", "BOOM100"]) {
    const payload = createDeliveryPayload({
      event: "new_signal", source: "RESEARCH_SHADOW", marketId,
      paper: true, live: false, status: "SHADOW",
      executionMode: "DEMO_MANUAL"
    });
    assert.equal(payload.source, "RESEARCH_LIVE_ALERT_PILOT");
    assert.equal(payload.status, "PILOT");
    assert.equal(payload.alertMode, "LIVE_MARKET_PILOT");
    assert.equal(payload.pilot, true);
    assert.equal(payload.paper, false);
    assert.equal(payload.live, false);
    assert.equal(payload.executionMode, "DEMO_MANUAL");
  }
});

test("other markets remain on the existing shadow-only delivery path", () => {
  const payload = createDeliveryPayload({
    event: "new_signal", source: "RESEARCH_SHADOW", marketId: "R_25",
    paper: true, live: false, status: "SHADOW"
  });
  assert.equal(payload.source, "RESEARCH_SHADOW");
  assert.equal(payload.status, "SHADOW");
  assert.equal(payload.paper, true);
  assert.equal(payload.live, false);
});

test("generic Telegram delivery excludes R75 because its dedicated M15 route owns delivery", () => {
  assert.equal(isGenericResearchDeliveryEligible({ marketId: "R_75" }), false);
  assert.equal(isGenericResearchDeliveryEligible({ marketId: "R_100" }), true);
  assert.equal(isGenericResearchDeliveryEligible({ marketId: "R_25" }), true);
  assert.equal(isGenericResearchDeliveryEligible({ marketId: "R_10" }), false);
  assert.equal(isGenericResearchDeliveryEligible(null), false);
});

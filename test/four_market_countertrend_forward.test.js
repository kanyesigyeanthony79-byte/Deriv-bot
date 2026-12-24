"use strict";
const test = require("node:test");
// The module validates its market at load time; use a supported research market for unit tests.
process.env.RESEARCH_MARKET = process.env.RESEARCH_MARKET || "JD75";
const assert = require("node:assert/strict");
const { atr, outcome, counts, isOutsideCooldown, isFreshForTelegram, enterAndDeliver } = require("../scripts/multi_market_countertrend_forward");

const candle = (epoch, open, high, low, close) => ({ epoch, open, high, low, close });

test("ATR includes true range and previous-close gaps", () => {
  const rows = Array.from({ length: 15 }, (_, i) => candle(i * 900, 100, 101, 99, 100));
  rows[14] = candle(14 * 900, 100, 105, 100, 104);
  assert.equal(atr(rows, 14, 14), 31 / 14);
});

test("open BUY trade resolves at TP1 when target is reached", () => {
  const trade = { status: "open", direction: "BUY", entry: 100, atr: 2, barsHeld: 0 };
  outcome(trade, candle(900, 100, 103, 99, 102));
  assert.equal(trade.status, "TP1");
  assert.equal(trade.exitPrice, 102);
  assert.equal(trade.R, 1);
});

test("open SELL trade resolves at SL when stop is reached", () => {
  const trade = { status: "open", direction: "SELL", entry: 100, atr: 2, barsHeld: 0 };
  outcome(trade, candle(900, 100, 103, 99, 102));
  assert.equal(trade.status, "SL");
  assert.equal(trade.exitPrice, 102);
  assert.equal(trade.R, -1);
});

test("counts report TP1 and SL separately and calculate resolved win rate", () => {
  const result = counts([
    { status: "TP1", R: 1 },
    { status: "SL", R: -1 },
    { status: "open" },
    { status: "FILTERED_OUT" }
  ]);
  assert.equal(result.candidates, 4);
  assert.equal(result.tp1, 1);
  assert.equal(result.sl, 1);
  assert.equal(result.open, 1);
  assert.equal(result.filteredOut, 1);
  assert.equal(result.resolved, 2);
  assert.equal(result.winRatePct, 50);
});

test("cooldown accepts the first candidate and blocks candidates inside 24 M15 bars", () => {
  assert.equal(isOutsideCooldown(100000, null), true);
  assert.equal(isOutsideCooldown(100000 + 24 * 900, 100000), false);
  assert.equal(isOutsideCooldown(100000 + 24 * 900 + 1, 100000), true);
});

test("Telegram delivery skips stale research signals and accepts only fresh entry timestamps", () => {
  const now = 1_800_000_000;
  assert.equal(isFreshForTelegram(now - 900, now), true);
  assert.equal(isFreshForTelegram(now - 901, now), false);
  assert.equal(isFreshForTelegram(now + 1, now), false);
  assert.equal(isFreshForTelegram(null, now), false);
});

test("Telegram delivery counts include every journal record and separate stale, failed, and sent outcomes", () => {
  const { deliveryCounts } = require("../scripts/multi_market_countertrend_forward");
  const result = deliveryCounts([
    { telegramDelivery: "sent" },
    { telegramDelivery: "sent" },
    { telegramDelivery: "stale_skipped" },
    { telegramDelivery: "failed" },
    { telegramDelivery: "not_configured" },
    { status: "FILTERED_OUT" }
  ]);
  assert.deepEqual(result, { sent: 2, stale_skipped: 1, failed: 1, not_configured: 1, pending: 0, not_applicable: 1, outcome_sent: 0, outcome_failed: 0, outcome_pending: 0 });
});

test("live entry handler evaluates the forming candle open and preserves the freshness gate", async () => {
  const t = { market: "JD75", direction: "BUY", confirmationEpoch: 1000, atr: 10, ema20AtConfirmation: 100, status: "awaiting_entry" };
  await enterAndDeliver(t, candle(1900, 120, 121, 119, 120), 2200);
  assert.equal(t.status, "open");
  assert.equal(t.entryEpoch, 1900);
  assert.equal(t.entry, 120);
  assert.equal(t.extensionAtr, 2);
  assert.equal(t.telegramDelivery, "not_configured");
  assert.equal(t.brokerExecutionAllowed, undefined);
});

test("live entry handler filters an entry that fails the frozen extension threshold", async () => {
  const t = { market: "JD75", direction: "SELL", confirmationEpoch: 1000, atr: 10, ema20AtConfirmation: 100, status: "awaiting_entry" };
  await enterAndDeliver(t, candle(1900, 105, 106, 104, 105), 2200);
  assert.equal(t.status, "FILTERED_OUT");
  assert.equal(t.extensionAtr, 0.5);
  assert.equal(t.telegramDelivery, undefined);
});

test("outcome delivery reporting counts TP1, SL and timeout notifications independently", () => {
  const { deliveryCounts } = require("../scripts/multi_market_countertrend_forward");
  const result = deliveryCounts([
    { status: "TP1", telegramOutcomeDelivery: "sent" },
    { status: "SL", telegramOutcomeDelivery: "failed" },
    { status: "TIMEOUT", telegramOutcomeDelivery: "pending" },
    { status: "AMBIGUOUS_SL", telegramOutcomeDelivery: "not_configured" }
  ]);
  assert.equal(result.outcome_sent, 1);
  assert.equal(result.outcome_failed, 1);
  assert.equal(result.outcome_pending, 1);
});

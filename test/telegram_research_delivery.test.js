"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "..", "cloudflare", "archive", "deriv-telegram-alerts.live.js");
const source = fs.readFileSync(sourcePath, "utf8");

function loadWorker() {
  const telegramCalls = [];
  const mockFetch = async (url, options) => {
    telegramCalls.push({ url: String(url), options });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };
  const executable = source
    .replace("export class ExecutionQueue", "class ExecutionQueue")
    .replace("export default {", "const worker = {")
    + "\nglobalThis.__worker = worker;";
  const sandbox = {
    Response, Request, URL, Headers, console, Date, Math, JSON, String, Number,
    Object, Array, Map, Set, RegExp, fetch: mockFetch
  };
  vm.runInNewContext(executable, sandbox, { filename: "deriv-telegram-alerts.live.js" });
  return { worker: sandbox.__worker, telegramCalls };
}

function request(worker, payload, env) {
  return worker.fetch(new Request("https://worker.test/shadow/research", {
    method: "POST",
    headers: { "X-API-Key": "test-secret", "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }), { SIGNAL_API_KEY: "test-secret", TELEGRAM_BOT_TOKEN: "mock-token", TELEGRAM_CHAT_ID: "mock-chat", ...env });
}

test("R75 M15 countertrend route accepts only the frozen paper forward-test contract", async () => {
  const { worker, telegramCalls } = loadWorker();
  const valid = {
    source: "RESEARCH_SHADOW", event: "new_signal",
    strategyId: "R75_M15_COUNTERTREND_EXPANSION_V1",
    strategyLabel: "R75 M15 Countertrend Expansion v1",
    marketId: "R_75", market: "Volatility 75 Index", timeframe: "M15",
    signalId: "r75-forward-001", direction: "BUY", entry: 1234.5,
    atrAtSignal: 18.2, ema20ExtensionAtr: 1.4, ema20ExtensionPass: false,
    holdingCandles: 24, macroMoveThresholdAtr: 4,
    paper: true, live: false, status: "SHADOW", marketMode: "LIVE_MARKET",
    executionMode: "DEMO_MANUAL", forwardTest: true, brokerExecutionAllowed: false
  };
  const response = await request(worker, valid);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.equal(telegramCalls.length, 1);
  assert.match(JSON.parse(telegramCalls[0].options.body).text, /FORWARD RESEARCH ONLY/);
  assert.match(JSON.parse(telegramCalls[0].options.body).text, /No MT5, broker queue, or automatic execution/);

  const unsafe = await request(worker, { ...valid, brokerExecutionAllowed: true, signalId: "r75-forward-002" });
  assert.equal(unsafe.status, 403);
  assert.equal(telegramCalls.length, 1);
});

test("Step Index 300 route validates frozen M5 timing and ratios before mocked delivery", async () => {
  const { worker, telegramCalls } = loadWorker();
  const valid = {
    source: "STEP300_FORWARD_TEST", event: "new_signal",
    strategyId: "STEP300_0P50_THRESHOLD", strategyLabel: "Step 300 threshold",
    marketId: "stpRNG3", market: "Step Index 300", timeframe: "M5",
    entryTimeframe: "M5", signalId: "step300-forward-001", direction: "SELL",
    entry: 987.6, fifthCandleBodyRatio: 0.62, emaSeparationMedianRanges: 0.7,
    holdingCandles: 6, holdingMinutes: 30, signalEpoch: 1766470000,
    entryEpoch: 1766470300, paper: true, live: false, status: "PAPER",
    marketMode: "LIVE_MARKET", executionMode: "DEMO_MANUAL",
    forwardTest: true, brokerExecutionAllowed: false
  };
  const response = await request(worker, valid);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.equal(telegramCalls.length, 1);
  const message = JSON.parse(telegramCalls[0].options.body).text;
  assert.match(message, /STEP INDEX 300/);
  assert.match(message, /FORWARD TEST \/ PAPER ONLY/);

  const invalidTiming = await request(worker, {
    ...valid, signalId: "step300-forward-002", entryEpoch: valid.signalEpoch + 600
  });
  assert.equal(invalidTiming.status, 400);
  const invalidBodyRatio = await request(worker, {
    ...valid, signalId: "step300-forward-003", fifthCandleBodyRatio: 0.91
  });
  assert.equal(invalidBodyRatio.status, 400);
  assert.equal(telegramCalls.length, 1);
});

test("mock transport is the only Telegram destination used by the route tests", async () => {
  const { worker, telegramCalls } = loadWorker();
  const response = await request(worker, {
    source: "RESEARCH_SHADOW", event: "new_signal",
    strategyId: "R75_M15_COUNTERTREND_EXPANSION_V1",
    marketId: "R_75", timeframe: "M15", signalId: "r75-mock-transport",
    direction: "SELL", entry: 100, atrAtSignal: 5, holdingCandles: 24,
    macroMoveThresholdAtr: 4, paper: true, live: false, status: "SHADOW",
    marketMode: "LIVE_MARKET", executionMode: "DEMO_MANUAL",
    forwardTest: true, brokerExecutionAllowed: false
  });
  assert.equal(response.status, 200);
  assert.equal(telegramCalls.length, 1);
  assert.equal(telegramCalls[0].url, "https://api.telegram.org/botmock-token/sendMessage");
  assert.equal(JSON.parse(telegramCalls[0].options.body).chat_id, "mock-chat");
});

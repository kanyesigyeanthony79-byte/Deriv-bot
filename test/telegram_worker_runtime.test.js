"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "..", "cloudflare", "archive", "deriv-telegram-alerts.live.js");
const source = fs.readFileSync(sourcePath, "utf8");
const executable = source
  .replace("export class ExecutionQueue", "class ExecutionQueue")
  .replace("export default {", "const worker = {")
  + "\nglobalThis.__telegramTest = { ExecutionQueue, worker, validateMt5Signal, validateMt5TradeEvent, shouldDeliverTelegramAlert, isVolatility10Alert };";
const sandbox = { Response, Request, URL, Headers, fetch, console, Date, Math, JSON, String, Number, Object, Array, Map, Set, RegExp };
vm.runInNewContext(executable, sandbox, { filename: "deriv-telegram-alerts.live.js" });
const { ExecutionQueue } = sandbox.__telegramTest;

function makeQueue() {
  const records = new Map();
  const storage = {
    async get(key) { return records.get(key); },
    async put(key, value) { records.set(key, value); },
    async delete(key) { return records.delete(key); },
    async transaction(fn) {
      return fn({
        get: async key => records.get(key),
        put: async (key, value) => records.set(key, value),
        delete: async key => records.delete(key)
      });
    }
  };
  const queue = new ExecutionQueue({ storage }, {});
  return { queue, records };
}
async function call(queue, route, method = "GET", body, query = "") {
  const response = await queue.fetch(new Request("https://queue" + route + query, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  }));
  return { status: response.status, body: await response.json() };
}

test("runtime queue rejects R10 from broker queue and deduplicates ordinary signals", async () => {
  const { queue } = makeQueue();
  const blocked = await call(queue, "/enqueue", "POST", { signalId: "r10-1", marketId: "R_10", category: "SCALP" });
  assert.equal(blocked.status, 403);
  const payload = { signalId: "r25-1", marketId: "R_25", category: "SCALP", direction: "BUY", signalAgeSeconds: 0 };
  const first = await call(queue, "/enqueue", "POST", payload);
  const duplicate = await call(queue, "/enqueue", "POST", payload);
  assert.equal(first.body.queued, true);
  assert.equal(first.body.duplicate, false);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(duplicate.body.status, "pending");
});

test("runtime queue enforces lease ownership and accepts a valid acknowledgement", async () => {
  const { queue } = makeQueue();
  await call(queue, "/enqueue", "POST", { signalId: "r25-2", marketId: "R_25", category: "SCALP", direction: "SELL", signalAgeSeconds: 0 });
  const next = await call(queue, "/next", "GET", undefined, "?clientId=demo-client-A");
  assert.equal(next.body.signal.signalId, "r25-2");
  const wrongOwner = await call(queue, "/ack", "POST", { signalId: "r25-2", clientId: "demo-client-B", status: "observed" });
  assert.equal(wrongOwner.status, 409);
  assert.equal(wrongOwner.body.reason, "lease_owner_mismatch");
  const ack = await call(queue, "/ack", "POST", { signalId: "r25-2", clientId: "demo-client-A", status: "observed", reason: "paper observation" });
  assert.equal(ack.status, 200);
  assert.equal(ack.body.acknowledged, true);
  const duplicateAck = await call(queue, "/ack", "POST", { signalId: "r25-2", clientId: "demo-client-A", status: "observed" });
  assert.equal(duplicateAck.body.duplicate, true);
});

test("R10 delivery reservation is idempotent and can be released for retry", async () => {
  const { queue } = makeQueue();
  const first = await call(queue, "/r10-delivery-reserve", "POST", { signalId: "r10-paper-001" });
  const inflight = await call(queue, "/r10-delivery-reserve", "POST", { signalId: "r10-paper-001" });
  assert.equal(first.body.success, true);
  assert.equal(inflight.body.inFlight, true);
  const release = await call(queue, "/r10-delivery-release", "POST", { signalId: "r10-paper-001" });
  assert.equal(release.body.retryable, true);
  const retry = await call(queue, "/r10-delivery-reserve", "POST", { signalId: "r10-paper-001" });
  assert.equal(retry.body.inFlight, false);
  const ack = await call(queue, "/r10-delivery-ack", "POST", { signalId: "r10-paper-001" });
  assert.equal(ack.body.success, true);
  const sentDuplicate = await call(queue, "/r10-delivery-reserve", "POST", { signalId: "r10-paper-001" });
  assert.equal(sentDuplicate.body.duplicate, true);
});

test("runtime health reports queue depth and invalid client identifiers are rejected", async () => {
  const { queue } = makeQueue();
  await call(queue, "/enqueue", "POST", { signalId: "r50-1", marketId: "R_50", category: "SCALP", direction: "BUY", signalAgeSeconds: 0 });
  const health = await call(queue, "/health");
  assert.equal(health.body.queueDepth, 1);
  const invalid = await call(queue, "/next", "GET", undefined, "?clientId=bad%20client");
  assert.equal(invalid.status, 400);
});


const { validateMt5Signal, validateMt5TradeEvent, shouldDeliverTelegramAlert, isVolatility10Alert } = sandbox.__telegramTest;

test("MT5 signal validator accepts only correctly formed observation/demo candidates", () => {
  const valid = {
    event: "new_signal", signalId: "r25-valid-01", marketId: "R_25", market: "Volatility 25 Index",
    direction: "BUY", entry: 100, livePrice: 100, stopLoss: 98, tp1: 102, tp2: 104,
    quality: "STRONG", priceValidation: "PASS", entryDeviationR: 0.1,
    category: "SCALP", signalAgeSeconds: 30
  };
  assert.equal(validateMt5Signal(valid), null);
  assert.match(validateMt5Signal({ ...valid, marketId: "R_75" }), /R_75 is reserved/);
  assert.match(validateMt5Signal({ ...valid, marketId: "R_10" }), /allow-list/);
  assert.match(validateMt5Signal({ ...valid, marketId: "R_999" }), /Market is not on the synthetic allow-list/);
  assert.match(validateMt5Signal({ ...valid, direction: "BUY", stopLoss: 101 }), /BUY levels are inconsistent/);
});

test("MT5 trade-event validator rejects live-account reports and malformed baskets", () => {
  const basket = {
    event: "basket_opened", signalId: "r25-basket-01", clientId: "DEMO-01",
    marketId: "R_25", direction: "BUY", entryPrice: 100, stopLoss: 98, tp1: 102, tp2: 104,
    accountCurrency: "USD", accountMode: "DEMO",
    positions: [
      { positionId: "1001", targetLeg: "TP1", entryPrice: 100, volume: 0.1 },
      { positionId: "1002", targetLeg: "TP1", entryPrice: 100, volume: 0.1 },
      { positionId: "1003", targetLeg: "TP2", entryPrice: 100, volume: 0.1 }
    ]
  };
  assert.equal(validateMt5TradeEvent(basket), null);
  assert.match(validateMt5TradeEvent({ ...basket, accountMode: "LIVE" }), /Only demo-account/);
  assert.match(validateMt5TradeEvent({ ...basket, positions: basket.positions.slice(0, 2) }), /exactly three positions/);
  assert.match(validateMt5TradeEvent({ ...basket, positions: [basket.positions[0], basket.positions[0], basket.positions[2]] }), /Duplicate opened positionId/);
});

test("Telegram alert policy keeps R10 paper-only and blocks disallowed R75 ordinary alerts", () => {
  const env = { R10_PAPER_ROUTE_ENABLED: "true", R10_EMERGENCY_KILL_SWITCH: "false", R10_LEGACY_ROLLBACK_ENABLED: "false" };
  const validR10 = {
    event: "new_signal", marketId: "R_10", providerId: "volatility10_transition_lowvol_1r_forward_v1",
    strategyVersion: "volatility10_transition_lowvol_1r_forward_v1", timeframe: "M5",
    forwardTest: true, status: "PAPER", paper: true, live: false, brokerExecutionAllowed: false
  };
  assert.equal(isVolatility10Alert({ marketId: "Volatility 10 Index" }), true);
  assert.equal(isVolatility10Alert({ marketId: "Volatility 100 Index" }), false);
  assert.equal(shouldDeliverTelegramAlert(validR10, env), true);
  assert.equal(shouldDeliverTelegramAlert({ ...validR10, live: true }, env), false);
  assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_75", direction: "BUY" }, env), false);
  assert.equal(shouldDeliverTelegramAlert({ event: "daily_summary" }, env), true);
});


test("Telegram Worker outer route enforces methods and API-key authentication", async () => {
  const { worker } = sandbox.__telegramTest;
  const env = { SIGNAL_API_KEY: "test-secret" };
  const callWorker = (method, key, path = "/") => worker.fetch(new Request("https://worker.test" + path, {
    method,
    headers: key === undefined ? {} : { "X-API-Key": key },
    body: method === "POST" ? JSON.stringify({ event: "unknown" }) : undefined
  }), env);
  assert.equal((await callWorker("PATCH", "test-secret")).status, 405);
  assert.equal((await callWorker("POST", undefined)).status, 401);
  assert.equal((await callWorker("POST", "wrong-secret")).status, 401);
  assert.equal((await callWorker("GET", "wrong-secret")).status, 401);
  assert.equal((await callWorker("OPTIONS", undefined)).status, 200);
});

test("Telegram Worker rejects unapproved research events before delivery", async () => {
  const { worker } = sandbox.__telegramTest;
  const response = await worker.fetch(new Request("https://worker.test/shadow/research", {
    method: "POST",
    headers: { "X-API-Key": "test-secret", "Content-Type": "application/json" },
    body: JSON.stringify({ event: "unknown", marketId: "R_25" })
  }), { SIGNAL_API_KEY: "test-secret" });
  assert.equal(response.status, 403);
});


test("research route rejects malformed JSON, Volatility 10 and unapproved strategies", async () => {
  const { worker } = sandbox.__telegramTest;
  const env = { SIGNAL_API_KEY: "test-secret" };
  const send = body => worker.fetch(new Request("https://worker.test/shadow/research", {
    method: "POST",
    headers: { "X-API-Key": "test-secret", "Content-Type": "application/json" },
    body
  }), env);
  const malformed = await send("{");
  assert.equal(malformed.status, 400);
  const volatility10 = await send(JSON.stringify({
    source: "RESEARCH_SHADOW", event: "new_signal", marketId: "R_10",
    strategyId: "M15_M5_EMA_PULLBACK", signalId: "r10-shadow-01", direction: "BUY",
    paper: true, live: false, status: "SHADOW", marketMode: "LIVE_MARKET", executionMode: "DEMO_MANUAL"
  }));
  assert.equal(volatility10.status, 403);
  const unapproved = await send(JSON.stringify({
    source: "RESEARCH_SHADOW", event: "new_signal", marketId: "R_25",
    strategyId: "UNAPPROVED_STRATEGY", signalId: "r25-shadow-01", direction: "BUY",
    paper: true, live: false, status: "SHADOW", marketMode: "LIVE_MARKET", executionMode: "DEMO_MANUAL"
  }));
  assert.equal(unapproved.status, 403);
});


test("MT5 routes remain closed unless server-side observation or execution gates are enabled", async () => {
  const { worker } = sandbox.__telegramTest;
  const callWorker = (path, method, env) => worker.fetch(new Request("https://worker.test" + path, {
    method,
    headers: { "X-API-Key": "test-secret", "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify({}) : undefined
  }), { SIGNAL_API_KEY: "test-secret", ...env });
  const ingestClosed = await callWorker("/mt5/ingest", "POST", {});
  assert.equal(ingestClosed.status, 403);
  const nextClosed = await callWorker("/mt5/next?mode=observe&clientId=demo-client", "GET", {});
  assert.equal(nextClosed.status, 403);
  const executeClosed = await callWorker("/mt5/next?mode=execute&clientId=demo-client", "GET", {
    MT5_OBSERVATION_ENABLED: "true", MT5_EXECUTION_ENABLED: "false"
  });
  assert.equal(executeClosed.status, 403);
  const observeWithoutQueue = await callWorker("/mt5/ingest", "POST", {
    MT5_OBSERVATION_ENABLED: "true", MT5_EXECUTION_ENABLED: "false"
  });
  assert.equal(observeWithoutQueue.status, 503);
});


test("daily summaries remain permitted while ordinary blocked-pair alerts stay blocked", () => {
  assert.equal(shouldDeliverTelegramAlert({ event: "daily_summary" }, {}), true);
  assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_75", direction: "BUY" }, {}), false);
});

test("MT5 outcome events accept valid demo closures and reject malformed or live reports", () => {
  const closed = {
    event: "position_closed", signalId: "r25-outcome-01", clientId: "DEMO-01",
    marketId: "R_25", direction: "BUY", entryPrice: 100, stopLoss: 98, tp1: 102, tp2: 104,
    accountCurrency: "USD", accountMode: "DEMO", dealTicket: "2001", positionId: "1001",
    targetLeg: "TP1", closeReason: "TP", closePrice: 102, volume: 0.1,
    realizedProfit: 0.2, closeTime: 1766470000
  };
  assert.equal(validateMt5TradeEvent(closed), null);
  assert.match(validateMt5TradeEvent({ ...closed, accountMode: "LIVE" }), /Only demo-account/);
  assert.match(validateMt5TradeEvent({ ...closed, closeReason: "UNKNOWN" }), /Invalid closeReason/);
  assert.match(validateMt5TradeEvent({ ...closed, positionId: "not-numeric" }), /Invalid positionId/);
  assert.match(validateMt5TradeEvent({ ...closed, realizedProfit: "NaN" }), /Invalid numeric field/);
});

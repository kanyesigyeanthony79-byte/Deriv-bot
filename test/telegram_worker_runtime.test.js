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
  + "\nglobalThis.__telegramTest = { ExecutionQueue, worker };";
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

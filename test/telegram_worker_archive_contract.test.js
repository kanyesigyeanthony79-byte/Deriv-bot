"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sourcePath = path.join(__dirname, "..", "cloudflare", "archive", "deriv-telegram-alerts.live.js");
const source = fs.readFileSync(sourcePath, "utf8");

test("archived Telegram Worker retains its persistent Durable Object queue contract", () => {
  assert.match(source, /export class ExecutionQueue/);
  assert.match(source, /this\.ctx\.storage\.transaction/);
  for (const route of ["/enqueue", "/next", "/ack", "/health", "/basket-opened", "/trade-event", "/trade-notification-ack", "/trades"]) {
    assert.ok(source.includes('u.pathname==="' + route + '"'), "missing Durable Object route " + route);
  }
});

test("archived queue retains lease ownership, duplicate protection, and notification acknowledgement", () => {
  for (const invariant of [
    "leaseUntil",
    "leaseClient",
    "lease_owner_mismatch",
    "duplicate:true",
    'rec.notifications[notificationId].status="sent"',
    'status:"pending"',
    "r10-delivery-reserve",
    "r10-delivery-ack",
    "r10-delivery-release"
  ]) {
    assert.ok(source.includes(invariant), "missing queue invariant " + invariant);
  }
});

test("archived Worker preserves R10 paper-only and no-execution gates", () => {
  assert.match(source, /R_10 is forward-test-only and cannot enter the broker execution queue/);
  assert.match(source, /R10_PAPER_ROUTE_ENABLED/);
  assert.match(source, /R10_EMERGENCY_KILL_SWITCH/);
  assert.match(source, /R10_LEGACY_ROLLBACK_ENABLED/);
  assert.match(source, /brokerExecutionAllowed/);
  assert.doesNotMatch(source, /\b\d{8,}:[A-Za-z0-9_-]{20,}\b/, "Telegram bot token must never be committed");
});

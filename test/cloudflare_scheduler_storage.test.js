"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Cloudflare scheduler does not persist a KV diagnostic on every cron tick", () => {
  const source = fs.readFileSync(path.join(__dirname, "../cloudflare/deriv-mtf-watchdog.js"), "utf8");
  assert.doesNotMatch(source, /STATE\.put\(["']scheduler_last_tick["']/);
  assert.match(source, /console\.log\(["']R10_PAPER_SCHEDULER_TICK["']/);
  assert.match(source, /console\.log\(["']LEGACY_EXTERNAL_SCHEDULER_TICK["']/);
});

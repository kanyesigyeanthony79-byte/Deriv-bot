"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const html = fs.readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");

test("main dashboard is restricted to the commissioned JD75 manual signal provider", () => {
  assert.match(html, /Jump 75 Index · JD75/);
  assert.match(html, /JD75 · ACTIVE MANUAL SIGNALS/);
  assert.match(html, /\.\/research\/multi-market-countertrend-forward\/JD75\/latest-report\.json/);
  assert.match(html, /id="metrics"/);
  assert.match(html, /id="active"/);
  assert.match(html, /id="trades"/);
  assert.match(html, /Manual confirmation only/);
  assert.match(html, /does not place trades or authorize automatic broker execution/);
  assert.doesNotMatch(html, /r10-paper-system|promotedMetrics|new-markets-system|signal-collection\.html/);
});

test("dashboard inline JavaScript parses", () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0, "no inline dashboard script found");
  for (const match of scripts) assert.doesNotThrow(() => new Function(match[1]));
});

test("JD75 report refresh is manual and periodic", () => {
  assert.match(html, /id="refresh"/);
  assert.match(html, /addEventListener\("click",load\)/);
  assert.match(html, /setInterval\(load,60000\)/);
  assert.match(html, /cache:"no-store"/);
});

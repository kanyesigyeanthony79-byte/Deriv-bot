"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { MARKETS } = require("../research_shadow_telegram_collector");

test("retired 1HZ10V and 1HZ75V are absent from the shared research collector", () => {
  const ids = new Set(MARKETS.map(([id]) => id));
  assert.equal(ids.has("1HZ10V"), false);
  assert.equal(ids.has("1HZ75V"), false);
});

test("New Markets dashboard no longer lists retired 1HZ10V", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const section = html.slice(html.indexOf('id="new-markets-system"'));
  assert.doesNotMatch(section, /\["1HZ10V","Volatility 10 \(1s\) Index"\]/);
  assert.match(section, /\["1HZ75V","Volatility 75 \(1s\) Index"\]/);
  assert.match(section, /\["MARKETS IN THIS TAB",String\(ids\.length\)\]/);
});

test("100-signal collection includes the current 13 eligible markets", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "signal-collection.html"), "utf8");
  const script = html.slice(html.indexOf("<script>"));
  const eligible = [
    "R_25", "R_50", "JD75", "JD100", "CRASH500", "BOOM500",
    "frxXAUUSD", "1HZ75V", "R_100", "JD25", "JD50",
    "BOOM100", "CRASH100"
  ];
  for (const id of eligible) assert.ok(script.includes('["'+id+'"'), "collection register missing "+id);
  for (const isolated of ["R_10", "R_75", "RB100", "RB200"]) {
    assert.ok(!script.includes('["'+isolated+'"'), "isolated market must not enter the shared collection: "+isolated);
  }
  assert.match(script, /const COLLECTION_TARGET=MARKETS\.length\*100/);
  assert.match(html, /13 eligible markets/);
  assert.match(html, /id="targetTotal">1,300</);
});

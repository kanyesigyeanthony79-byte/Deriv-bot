"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "..", "signal-collection.html"), "utf8");

test("100-signal collection covers the current 14 eligible markets including the 1-second indices", () => {
  const eligible = ["R_25", "R_50", "JD75", "JD100", "CRASH500", "BOOM500", "frxXAUUSD", "1HZ10V", "1HZ75V", "R_100", "JD25", "JD50", "BOOM100", "CRASH100"];
  for (const id of eligible) assert.ok(html.includes('["' + id + '"'), "missing market " + id);
  assert.ok(html.includes("const COLLECTION_TARGET=MARKETS.length*100"));
  assert.ok(html.includes("14 eligible markets"));
  for (const isolated of ["R_10", "R_75", "RB100", "RB200"]) {
    assert.ok(!html.includes('["' + isolated + '"'), "isolated market must not enter shared collection: " + isolated);
  }
});

test("collection page tolerates an empty or unavailable optional journal without hiding other sources", () => {
  assert.ok(html.includes('if(!raw.trim())throw new Error("file is empty")'));
  assert.ok(html.includes('return {label,kind,signals:[],error:url+" · "+error.message}'));
  assert.ok(html.includes("PARTIAL DATA:"));
  assert.ok(html.includes("deliveryError"));
});

test("collection page inline JavaScript parses", () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0, "no inline collection script found");
  for (const match of scripts) assert.doesNotThrow(() => new Function(match[1]));
});

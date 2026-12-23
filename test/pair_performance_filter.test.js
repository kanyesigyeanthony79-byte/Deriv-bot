"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ALLOWED_PAIR_DIRECTIONS, isAllowedPairDirection, pairDirectionKey } = require("../pair_performance_filter");

test("only evidence-qualified market directions are enabled", () => {
  assert.deepEqual(ALLOWED_PAIR_DIRECTIONS, [
    "frxXAUUSD / SELL",
    "RB200 / BUY",
    "JD50 / BUY"
  ]);
  assert.equal(isAllowedPairDirection("frxXAUUSD", "SELL"), true);
  assert.equal(isAllowedPairDirection("RB200", "BUY"), true);
  assert.equal(isAllowedPairDirection("JD50", "BUY"), true);
  assert.equal(isAllowedPairDirection("RB200", "SELL"), false);
  assert.equal(isAllowedPairDirection("BOOM500", "BUY"), false);
  assert.equal(isAllowedPairDirection("frxXAUUSD", "BUY"), false);
});
test("pair direction keys normalize direction casing", () => {
  assert.equal(pairDirectionKey("RB200", "buy"), "RB200 / BUY");
});

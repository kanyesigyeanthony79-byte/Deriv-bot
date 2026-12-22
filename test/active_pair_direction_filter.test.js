"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadHelpers(relativePath) {
  const source = fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");
  const prefix = source.slice(0, source.indexOf("const MT5_ALLOWED_MARKETS"));
  const sandbox = {};
  vm.runInNewContext(`${prefix}\nthis.__test = { isVolatility10Alert, activePairDirectionBlock, weakPairExtensionBlock, shouldDeliverTelegramAlert };`, sandbox, { filename: relativePath });
  return sandbox.__test;
}

for (const relativePath of [
  "workers/deriv-telegram-alerts/worker.js",
  "cloudflare/deriv-telegram-alerts.js"
]) {
  test(`${relativePath} applies the five-cohort active filter`, () => {
    const { activePairDirectionBlock, weakPairExtensionBlock, shouldDeliverTelegramAlert, isVolatility10Alert } = loadHelpers(relativePath);
    const env = { R10_PAPER_ROUTE_ENABLED: "false", R10_EMERGENCY_KILL_SWITCH: "false" };

    for (const [marketId, direction] of [
      ["BOOM100", "SELL"],
      ["R_75", "SELL"],
      ["frxXAUUSD", "BUY"],
      ["R_50", "BUY"],
      ["RB100", "BUY"]
    ]) {
      const signal = { event: "new_signal", marketId, direction };
      assert.equal(activePairDirectionBlock(signal), true, `${marketId}/${direction} should be blocked`);
      assert.equal(shouldDeliverTelegramAlert(signal, env), false);
    }

    assert.equal(activePairDirectionBlock({ event: "new_signal", marketId: "R_10", direction: "SELL" }), false);
    assert.equal(isVolatility10Alert({ marketId: "R_10", market: "Volatility 10 Index" }), true);
    assert.equal(isVolatility10Alert({ marketId: "R_100", market: "Volatility 100 Index" }), false);
    assert.equal(isVolatility10Alert({ marketId: "1HZ10V", market: "Volatility 10 (1s) Index" }), false);
    assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "JD50", direction: "BUY" }, env), true);
    for (const direction of ["BUY", "SELL"]) {
      assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_75", direction }, env), false,
        "all non-dedicated R75 signal directions must be blocked");
    }
    assert.equal(activePairDirectionBlock({ event: "outcome", marketId: "R_75", direction: "SELL" }), false);
    assert.equal(shouldDeliverTelegramAlert({ event: "outcome", marketId: "R_75", direction: "SELL" }, env), true);
    assert.equal(shouldDeliverTelegramAlert({ event: "daily_summary" }, env), true);
    assert.equal(weakPairExtensionBlock({ event: "new_signal", marketId: "R_25", direction: "SELL", extensionAtr: 1.2501 }), true);
    assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_25", direction: "SELL", extensionAtr: 1.2501 }, env), false);
    assert.equal(weakPairExtensionBlock({ event: "new_signal", marketId: "R_25", direction: "SELL", extensionAtr: 1.25 }), false);
    assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_25", direction: "SELL", extensionAtr: 1.25 }, env), true);
    assert.equal(weakPairExtensionBlock({ event: "new_signal", marketId: "R_10", direction: "SELL", extensionAtr: 2 }), true);
    assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "R_10", direction: "SELL", extensionAtr: 2 }, env), false);
    assert.equal(weakPairExtensionBlock({ event: "new_signal", marketId: "R_10", direction: "SELL" }), false);
    assert.equal(weakPairExtensionBlock({ event: "outcome", marketId: "R_25", direction: "SELL", extensionAtr: 2 }), false);
    assert.equal(shouldDeliverTelegramAlert({ event: "outcome", marketId: "R_25", direction: "SELL", extensionAtr: 2 }, env), true);
    assert.equal(shouldDeliverTelegramAlert({ event: "new_signal", marketId: "JD50", direction: "BUY", extensionAtr: 2 }, env), true);
  });
}

"use strict";

// Production alert allowlist based on the recovered delivered-signal journal
// through 2026-12-23. This gates new Telegram alerts only; all markets remain
// scanned so existing active signals can still be monitored and data retained.
const POLICY_VERSION = "PAIR_PERFORMANCE_ALLOWLIST_2026_12_23";
const ALLOWED_PAIR_DIRECTIONS = Object.freeze([
  "frxXAUUSD / SELL", // 18 wins / 26 resolved = 69.2%
  "RB200 / BUY",      // 10 wins / 17 resolved = 58.8%
  "JD50 / BUY"        // 9 wins / 18 resolved = 50.0%
]);
const allowed = new Set(ALLOWED_PAIR_DIRECTIONS);

function pairDirectionKey(marketId, direction) {
  return String(marketId || "").trim() + " / " + String(direction || "").trim().toUpperCase();
}
function isAllowedPairDirection(marketId, direction) {
  return allowed.has(pairDirectionKey(marketId, direction));
}
module.exports = { POLICY_VERSION, ALLOWED_PAIR_DIRECTIONS, pairDirectionKey, isAllowedPairDirection };

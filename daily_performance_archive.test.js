"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildDailyPerformanceArchive, legacyDate, mtfDate } = require("./daily_performance_archive");

test("archive reconstructs every recoverable day and separates signal pipelines", () => {
  const legacy = { signals: [
    { signalId:"L1", localDate:"2026-11-17", status:"sent", finalOutcome:"TP2", tp1Hit:true },
    { signalId:"L2", localDate:"2026-11-17", status:"delivery_failed", statusReason:"worker_502" },
    { signalId:"L3", createdAt:"2026-11-18T19:30:00.000Z", status:"sent", finalOutcome:"SL" }
  ], dailyReports: {
    "2026-11-17": { delivered:true, telegramConfirmed:true, attemptedAt:"2026-11-18T00:15:00.000Z", stats:{generated:2} }
  }};
  const mtf = { signals: [
    { signalId:"M1", entryCandleEpoch:Date.parse("2026-11-17T10:00:00Z")/1000, marketId:"R_50", status:"tp2_hit", telegramStatus:"sent", strategyVersion:"MTF_BASELINE_V1", tp1Hit:true },
    { signalId:"M2", entryCandleEpoch:Date.parse("2026-11-17T10:15:00Z")/1000, marketId:"R_50", status:"pending", telegramStatus:"not_sent" }
  ]};
  const a = buildDailyPerformanceArchive(legacy, mtf, "2026-11-19T00:00:00Z");
  const day = a.days.find(d => d.date === "2026-11-17");
  assert.ok(day);
  assert.equal(day.recordStatus, "verified_daily_report");
  assert.equal(day.legacy.generated, 2);
  assert.equal(day.legacy.wins, 1);
  assert.equal(day.legacy.missed, 1);
  assert.equal(day.multiTimeframe.generated, 2);
  assert.equal(day.multiTimeframe.wins, 1);
  assert.equal(day.multiTimeframe.missed, 1, "not-sent delivery states must be counted as missed");
  assert.equal(day.multiTimeframe.deliveryBreakdown.suppressed, 1);
  assert.equal(day.multiTimeframe.deliveryBreakdown.untracked, 0);
  assert.equal(day.multiTimeframe.deliveryBreakdown.sent, 1);
  assert.equal(day.legacy.signals[0].source, "legacy_15m");
  assert.equal(a.coverage.verifiedDailyReports, 1);
  assert.equal(legacyDate({createdAt:"2026-11-18T19:30:00.000Z"}), "2026-11-18");
  assert.equal(mtfDate({entryCandleEpoch:Date.parse("2026-11-17T10:00:00Z")/1000}), "2026-11-17");
});

test("daily summaries expose strategy-version aggregates without combining pipelines", () => {
  const a = buildDailyPerformanceArchive({ signals: [] }, { signals: [
    { signalId: "B1", entryCandleEpoch: Date.parse("2026-11-17T10:00:00Z") / 1000, marketId: "R_50", status: "tp2_hit", telegramStatus: "sent", strategyVersion: "MTF_BASELINE_V1" },
    { signalId: "B2", entryCandleEpoch: Date.parse("2026-11-17T10:15:00Z") / 1000, marketId: "R_50", status: "stopped", telegramStatus: "suppressed", strategyVersion: "MTF_BASELINE_V1" },
    { signalId: "U1", entryCandleEpoch: Date.parse("2026-11-17T10:30:00Z") / 1000, marketId: "R_50", status: "pending", telegramStatus: "sent" }
  ]});
  const day = a.days[0];
  assert.deepEqual(day.multiTimeframe.byStrategy.map(row => row.strategyVersion), ["MTF_BASELINE_V1", "UNVERSIONED"]);
  assert.equal(day.multiTimeframe.byStrategy[0].generated, 2);
  assert.equal(day.multiTimeframe.byStrategy[0].wins, 1);
  assert.equal(day.multiTimeframe.byStrategy[0].losses, 1);
  assert.equal(day.multiTimeframe.byStrategy[0].winRate, 50);
  assert.equal(day.multiTimeframe.byStrategy[1].unresolved, 1);
});

test("unconfirmed days are reconstructed and missing days are never invented", () => {
  const a = buildDailyPerformanceArchive({signals:[
    {signalId:"A",localDate:"2026-11-13",status:"sent",finalOutcome:"UNVERIFIED"}
  ]},{signals:[]});
  assert.equal(a.coverage.days,1);
  assert.equal(a.days[0].recordStatus,"reconstructed_from_journals");
  assert.equal(a.days[0].reportDelivery,"no_saved_delivery_record");
  assert.equal(a.days[0].legacy.unverified,1);
});

test("an unconfirmed saved daily record is not verified", () => {
  const a = buildDailyPerformanceArchive({signals:[],dailyReports:{
    "2026-11-18":{delivered:false,telegramConfirmed:false,stats:{generated:9}}
  }},{signals:[]});
  assert.equal(a.days[0].recordStatus,"reconstructed_from_journals");
  assert.equal(a.days[0].reportDelivery,"delivery_not_confirmed");
});

test("missing timestamps do not create a false 1970 archive date", () => {
  const a = buildDailyPerformanceArchive({signals:[
    {signalId:"NO-DATE",localDate:null,createdAt:null,candleEpoch:null,status:"sent"}
  ]},{signals:[
    {signalId:"NO-MTF-DATE",entryCandleEpoch:null,createdEpoch:null,status:"pending"}
  ]});
  assert.equal(a.coverage.days,0);
});

test("archive preserves upgraded research snapshots from saved daily reports", () => {
  const saved = { signals: [], dailyReports: {
    "2026-12-08": {
      delivered: true, telegramConfirmed: true,
      attemptedAt: "2026-12-09T05:48:39.000Z",
      stats: {
        upgradedResearch: [
          { market: "1HZ10V", generated: 1, sent: 1, wins: 0, losses: 1, resolved: 1, winRate: 0, sampleCount: 1 },
          { market: "JD75", generated: 0, sent: 0, wins: 0, losses: 0, resolved: 0, winRate: null, sampleCount: 3 }
        ],
        r75Countertrend: { generated: 2, tp1: 1, tp2: 1, sl: 0 }
      }
    }
  }};
  const a = buildDailyPerformanceArchive(saved, { signals: [] });
  const day = a.days.find(d => d.date === "2026-12-08");
  assert.equal(day.recordStatus, "verified_daily_report");
  assert.equal(day.upgradedResearch.length, 2);
  assert.equal(day.upgradedResearch[0].market, "1HZ10V");
  assert.equal(day.upgradedResearch[0].losses, 1);
  assert.equal(day.r75Countertrend.tp2, 1);
  assert.equal(day.researchSnapshot.status, "captured");
  assert.deepEqual(day.researchSnapshot.markets, ["1HZ10V", "JD75"]);
  assert.equal(a.coverage.daysWithUpgradedResearch, 1);
  assert.equal(a.coverage.daysWithoutUpgradedResearchSnapshot, 0);
});

test("missing upgraded research snapshots are explicitly unknown, not zero activity", () => {
  const a = buildDailyPerformanceArchive({ signals: [], dailyReports: {
    "2026-12-08": { delivered: true, telegramConfirmed: true, stats: { generated: 0 } }
  } }, { signals: [] });
  const day = a.days[0];
  assert.equal(day.researchSnapshot.status, "not_preserved");
  assert.deepEqual(day.upgradedResearch, []);
  assert.match(day.researchSnapshot.note, /unknown, not zero activity/);
  assert.equal(a.coverage.daysWithoutUpgradedResearchSnapshot, 1);
});

test("legacy delivered marker is accepted because the daily runner writes it only after delivery succeeds", () => {
  const a = buildDailyPerformanceArchive({signals:[],dailyReports:{
    "2026-11-18":{delivered:true,attemptedAt:"2026-11-19T00:15:00Z",stats:{generated:9}}
  }},{signals:[]});
  assert.equal(a.days[0].recordStatus,"verified_daily_report");
  assert.equal(a.days[0].reportDelivery,"telegram_confirmed");
});

test("archive dashboard script is syntactically valid", () => {
  const fs = require("node:fs");
  const html = fs.readFileSync(require("node:path").join(__dirname, "daily-performance-archive.html"), "utf8");
  const start = html.indexOf("<script>");
  const end = html.indexOf("</script>", start);
  assert.ok(start >= 0 && end > start, "dashboard script exists");
  assert.doesNotThrow(() => new Function(html.slice(start + 8, end)));
});

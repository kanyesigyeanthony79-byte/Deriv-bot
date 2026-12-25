"use strict";
const assert=require("node:assert/strict");
const r=require("./jd50_sell_combined_2r_research");

function c(epoch,open,high,low,close){return {epoch,open,high,low,close};}

// Sweep must take the previous 20-bar high and close back below it.
{
 const rows=Array.from({length:22},(_,i)=>c(i*900,10,11,9,10));
 rows[21]=c(21*900,10,12,9.5,10.5);
 const s=r.bearishSweep(rows,21);
 assert.ok(s);
 assert.equal(s.index,21);
 assert.equal(s.level,11);
}
// A wick above the high without a reclaim close is not a sweep.
{
 const rows=Array.from({length:22},(_,i)=>c(i*900,10,11,9,10));
 rows[21]=c(21*900,10,12,9.5,11.5);
 assert.equal(r.bearishSweep(rows,21),null);
}
// An old sweep outside the four completed-candle window is ignored.
{
 const rows=Array.from({length:27},(_,i)=>c(i*900,10,11,9,10));
 rows[22]=c(22*900,10,12,9.5,10.5);
 assert.equal(r.bearishSweep(rows,26),null);
}
// Incomplete candles must not be included in latestClosed.
{
 const rows=[c(0,10,11,9,10),c(900,10,11,9,10),c(1800,10,11,9,10)];
 assert.equal(r.latestClosed(rows,900,2700),2);
 assert.equal(r.latestClosed(rows,900,2699),1);
}
// 2R expectancy arithmetic: one win and two losses = 0R.
{
 const rows=[{epoch:1},{epoch:2},{epoch:3}];
 const fake=require("./five_market_historical_backtest");
 const original=fake.resolve;
 fake.resolve=(s)=>s.epoch===1?"TP":"SL";
 const stat=r.tradeStats(rows,1.5,2);
 fake.resolve=original;
 assert.equal(stat.expectancyR,0);
 assert.equal(stat.winRatePct,33.33);
}
console.log("JD50 SELL combined research tests passed");

"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {normalizeCandles,mergeCandles,summarize}=require("../scripts/one_market_candle_archive");
const candle=(epoch,open=100,high=102,low=99,close=101)=>({epoch,open,high,low,close});
test("normalizer retains only valid completed aligned M15 candles and deduplicates",()=>{
 const now=900*10+300;
 const rows=[candle(0),candle(900),candle(900,100,103,98,102),candle(1800),candle(2700),candle(3600,100,99,101,100),candle(4500)];
 const out=normalizeCandles(rows,now);
 assert.deepEqual(out.map(x=>x.epoch),[0,900,1800,2700,4500]);
 assert.equal(out[1].close,102);
});
test("merge deduplicates by epoch, sorts, and caps the archive",()=>{
 const out=mergeCandles([candle(1800),candle(0)],[candle(900),candle(1800,100,105,99,104)],2);
 assert.deepEqual(out.map(x=>x.epoch),[900,1800]);
 assert.equal(out[1].close,104);
});
test("coverage summary reports missing M15 intervals",()=>{
 assert.deepEqual(summarize([candle(0),candle(900),candle(2700)]),{count:3,firstEpoch:0,lastEpoch:2700,gaps:1});
});

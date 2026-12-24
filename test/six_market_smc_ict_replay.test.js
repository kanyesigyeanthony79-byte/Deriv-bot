"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {replay,stats,resolve}=require("../six_market_smc_ict_replay");
function candles(n=500){
 const out=[];let p=100;
 for(let i=0;i<n;i++){
  const d=Math.sin(i/5)*0.7+(i%17<8?0.25:-0.25);
  const o=p,cl=p+d,hi=Math.max(o,cl)+0.4,lo=Math.min(o,cl)-0.4;
  out.push({epoch:i*900,open:o,high:hi,low:lo,close:cl});p=cl;
 }
 return out;
}
test("replay remains research-only and partitions chronologically",()=>{
 const c=candles(),r=replay(c,{marketId:"TEST"});
 assert.equal(r.historicalOnly,true);assert.equal(r.forwardTesting,false);
 assert.equal(r.telegram,false);assert.equal(r.productionMutation,false);
 for(const row of r.results){
  assert.ok(row.train.trades>=0&&row.validation.trades>=0&&row.holdout.trades>=0);
 }
});
test("trade statistics include costs in expectancy",()=>{
 const s=stats([{outcome:"TP2",grossR:2,netR:1.95},{outcome:"SL",grossR:-1,netR:-1.05}]);
 assert.equal(s.trades,2);assert.equal(s.wins,1);assert.equal(s.losses,1);
 assert.equal(s.netR,0.9);assert.equal(s.expectancyR,0.45);
});
test("replay requires valid completed chronological OHLC history",()=>{
 const c=candles();c[20].epoch=c[19].epoch;
 assert.throws(()=>replay(c),/strictly chronological/);
});

test("replay isolates discontinuous candle segments",()=>{
 const c=candles(500);for(let i=250;i<c.length;i++)c[i].epoch+=900;
 const r=replay(c,{marketId:"GAP_TEST"});
 assert.equal(r.continuousSegments,2);
});

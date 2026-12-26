"use strict";
const assert=require("node:assert/strict");
const r=require("./jd50_sell_regime_entry_exit_research");
assert.equal(r.percentile([1,2,3,4],2),50);
assert.equal(r.percentile([],2),null);
const candles=Array.from({length:40},(_,i)=>({epoch:i*3600,open:100-i,high:102-i,low:98-i,close:99-i}));
assert.ok(r.adxAt(candles,30)===null || Number.isFinite(r.adxAt(candles,30)));
const s={entry:100,atr:1,index:1,h1:[
 {epoch:0,open:100,high:100,low:100,close:100},
 {epoch:3600,open:100,high:100.2,low:96.5,close:97},
 {epoch:7200,open:97,high:98,low:95,close:96}
]};
assert.equal(r.tradePath(s,1.5,2).outcome,"TP");
const stats=r.summarize([{path:{outcome:"TP",mfeR:2,maeR:.2,bars:3}},
 {path:{outcome:"SL",mfeR:.1,maeR:1,bars:2}}],2);
assert.equal(stats.resolved,2);
assert.equal(stats.expectancyR,0.5);
console.log("JD50 SELL regime/exit tests passed");

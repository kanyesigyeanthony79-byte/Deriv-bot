"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {counts,outcome,isOutsideCooldown}=require("../scripts/four_market_countertrend_forward");
const cfg={slAtr:1,tpAtr:1,maxBars:3};
test("counts TP, SL, timeout and filtered outcomes separately",()=>{const x=counts([{status:"TP1",R:1},{status:"SL",R:-1},{status:"TIMEOUT",R:0.2},{status:"FILTERED_OUT"},{status:"open"}]);assert.equal(x.candidates,5);assert.equal(x.eligible,4);assert.equal(x.filteredOut,1);assert.equal(x.tp1,1);assert.equal(x.sl,1);assert.equal(x.timeout,1);assert.equal(x.open,1);assert.equal(x.winRatePct,50);});
test("same-candle SL/TP collision is conservatively counted as SL",()=>{const t={status:"open",direction:"BUY",entry:100,atr:1,barsHeld:0};outcome(t,{epoch:900,high:102,low:98,close:100},cfg);assert.equal(t.status,"AMBIGUOUS_SL");assert.equal(t.R,-1);});
test("a target-only candle resolves at TP1",()=>{const t={status:"open",direction:"BUY",entry:100,atr:1,barsHeld:0};outcome(t,{epoch:900,high:101.1,low:100.1,close:101},cfg);assert.equal(t.status,"TP1");assert.equal(t.R,1);});
test("three untouched candles resolve as timeout at the third close",()=>{const t={status:"open",direction:"SELL",entry:100,atr:1,barsHeld:0};for(let i=1;i<=3;i++)outcome(t,{epoch:i*900,high:100.2,low:99.8,close:99.7},cfg);assert.equal(t.status,"TIMEOUT");assert.equal(t.R,0.3);});

test("enforces the same 24-candle candidate de-overlap as historical validation",()=>{assert.equal(isOutsideCooldown(100*900,null),true);assert.equal(isOutsideCooldown(125*900,100*900),true);assert.equal(isOutsideCooldown(124*900,100*900),false);});

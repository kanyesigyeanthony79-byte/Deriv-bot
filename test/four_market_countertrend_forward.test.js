"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {counts,outcome}=require("../scripts/four_market_countertrend_forward");
test("separates TP, SL, timeout and open outcomes",()=>{const x=counts([{status:"TP1"},{status:"TP2"},{status:"SL"},{status:"SL_AFTER_TP1"},{status:"TIMEOUT"},{status:"open"}]);assert.equal(x.signals,6);assert.equal(x.tp1Hits,0);assert.equal(x.tp2,1);assert.equal(x.sl,1);assert.equal(x.slAfterTp1,1);assert.equal(x.timeout,1);assert.equal(x.open,1);});
test("same-candle SL/TP collision is conservatively ambiguous",()=>{const t={status:"open",direction:"BUY",entry:100,atr:1,barsHeld:0,tp1Hit:false};outcome(t,{epoch:900,high:102,low:98,close:100},{sl:1,tp1:1,tp2:2,max:3});assert.equal(t.status,"AMBIGUOUS_SL");});

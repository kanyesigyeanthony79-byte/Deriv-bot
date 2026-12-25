"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {sweepAt,latestClosed,displacementAfterSweep}=require("./liquidity_sweep_historical_comparison");
function flat(n=25){return Array.from({length:n},(_,i)=>({epoch:i*900,open:100,high:101,low:99,close:100}));}
test("BUY sweep requires a wick below prior 20-bar low and close back above",()=>{const rows=flat();rows[24]={epoch:21600,open:100,high:101,low:98,close:100};const s=sweepAt(rows,24,"BUY");assert.ok(s);assert.equal(s.index,24);});
test("SELL sweep requires a wick above prior 20-bar high and close back below",()=>{const rows=flat();rows[24]={epoch:21600,open:100,high:102,low:99,close:100};const s=sweepAt(rows,24,"SELL");assert.ok(s);assert.equal(s.index,24);});
test("sweep without reclaim close is rejected",()=>{const rows=flat();rows[24]={epoch:21600,open:99,high:100,low:98,close:98.5};assert.equal(sweepAt(rows,24,"BUY"),null);});
test("only fully closed M15 candles are visible at H1 cutoff",()=>{const rows=flat();assert.equal(latestClosed(rows,21600),23);assert.equal(latestClosed(rows,22500),24);});
test("displacement requires same-direction body >= 1 ATR and outer-quartile close",()=>{const rows=flat(25);rows.push({epoch:22500,open:100,high:103,low:99.5,close:102.8});const sw={index:24,epoch:21600};assert.ok(displacementAfterSweep(rows,sw,"BUY",25));assert.equal(displacementAfterSweep(rows,sw,"SELL",25),null);});

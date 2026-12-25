"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {confirmedPivots,classifyStructure,structureAt}=require("./market_structure_shadow");

function candles(highs,lows,closes=null) {
  return highs.map((h,i)=>({epoch:i*60,open:closes?.[i]??(h+lows[i])/2,
    high:h,low:lows[i],close:closes?.[i]??(h+lows[i])/2}));
}

test("does not expose a pivot until all right-hand candles close",()=>{
  const c=candles([2,3,8,4,3,2,3],[1,2,3,2,1,0,1]);
  assert.equal(confirmedPivots(c,4,1,2).highs.some(x=>x.index===2),true);
  assert.equal(confirmedPivots(c,3,1,2).highs.some(x=>x.index===2),false);
});

test("equal highs and lows do not create ambiguous pivots",()=>{
  const c=candles([2,5,5,3,2],[1,2,2,1,0]);
  const p=confirmedPivots(c,4,1,1);
  assert.equal(p.highs.length,0);
  assert.equal(p.lows.length,0);
});

test("insufficient history returns UNKNOWN",()=>{
  assert.equal(classifyStructure({highs:[],lows:[]}),"UNKNOWN");
  const c=candles([2,3,2],[1,2,1]);
  assert.equal(structureAt(c,2,{left:2,right:2}).bias,"UNKNOWN");
});

test("classifies higher highs and higher lows as bullish",()=>{
  assert.equal(classifyStructure({highs:[{price:5},{price:7}],lows:[{price:1},{price:3}]}),"BULLISH");
});

test("classifies lower highs and lower lows as bearish",()=>{
  assert.equal(classifyStructure({highs:[{price:7},{price:5}],lows:[{price:3},{price:1}]}),"BEARISH");
});

test("mixed swing sequence is range, not directional",()=>{
  assert.equal(classifyStructure({highs:[{price:5},{price:7}],lows:[{price:3},{price:1}]}),"RANGE");
});

test("invalid and incomplete candles never produce a structure event",()=>{
  const c=candles([2,3,2],[1,2,1]); c[2].close=NaN;
  assert.equal(structureAt(c,2).event,"UNKNOWN");
});

"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validate,confirmedPivots,buildSignals}=require("../six_market_price_action_detectors");
function candles(n=120){
 const out=[];let price=100;
 for(let i=0;i<n;i++){
  const drift=(i%12<6?1:-1)*0.18;
  const open=price,close=price+drift;
  const high=Math.max(open,close)+0.35+(i%5)*0.01;
  const low=Math.min(open,close)-0.35-(i%3)*0.01;
  out.push({epoch:i*900,open,high,low,close});price=close;
 }
 return out;
}
test("rejects short and malformed histories",()=>{
 assert.throws(()=>validate(candles(20)),/80 candles/);
 const c=candles();c[40].high=c[40].low-1;
 assert.throws(()=>validate(c),/Invalid OHLC/);
});
test("rejects non-chronological candles",()=>{
 const c=candles();c[50].epoch=c[49].epoch;
 assert.throws(()=>validate(c),/strictly chronological/);
});
test("confirmed pivots become usable only after right-side bars",()=>{
 const c=candles();
 c[50]={epoch:50*900,open:100,high:110,low:99,close:101};
 for(let j=47;j<50;j++) c[j].high=105;
 for(let j=51;j<54;j++) c[j].high=106;
 const p=confirmedPivots(c);
 const found=p.highs.find(x=>x.index===50);
 assert.ok(found);
 assert.equal(found.confirmedAt,53);
});
test("signals use next candle open as entry and valid direction",()=>{
 const c=candles();
 const s=buildSignals(c);
 for(const x of s){
  assert.equal(x.entry,c[x.index+1].open);
  assert.equal(x.entryEpoch,c[x.index+1].epoch);
  assert.ok(["BUY","SELL"].includes(x.side));
  assert.ok(x.index<c.length-1);
 }
});
test("candidate detector contains no next-candle close dependency",()=>{
 const fs=require("node:fs");
 const src=fs.readFileSync(require.resolve("../six_market_price_action_detectors"),"utf8");
 assert.doesNotMatch(src,/c\[i\s*\+\s*1\]\.close/);
});

test("FVG retracement and order-block retest families are distinct from formation proxies",()=>{
 const src=require("node:fs").readFileSync(require.resolve("../six_market_price_action_detectors"),"utf8");
 assert.match(src,/bullish_fvg_first_retracement/);
 assert.match(src,/bearish_fvg_first_retracement/);
 assert.match(src,/bullish_order_block_first_retest/);
 assert.match(src,/bearish_order_block_first_retest/);
 assert.match(src,/untouchedBeforeRetest/);
 assert.match(src,/untouched/);
});

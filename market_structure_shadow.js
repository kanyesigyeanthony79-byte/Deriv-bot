"use strict";

// Research-only, completed-candle market structure helpers.
// Pivots are timestamped at their confirmation candle; no future candle is
// exposed to a decision made before that confirmation.
function validCandle(c) {
  return c && [c.epoch,c.open,c.high,c.low,c.close].every(Number.isFinite)
    && c.high >= Math.max(c.open,c.close)
    && c.low <= Math.min(c.open,c.close)
    && c.high >= c.low;
}

function confirmedPivots(candles, index, left=3, right=3) {
  if (!Array.isArray(candles) || !Number.isInteger(index) || index < 0
      || !Number.isInteger(left) || !Number.isInteger(right)
      || left < 1 || right < 1) return { highs:[], lows:[] };
  const highs=[], lows=[];
  const lastPivot=index-right;
  for(let p=left;p<=lastPivot;p++) {
    const candidate=candles[p];
    if(!validCandle(candidate)) continue;
    let isHigh=true,isLow=true;
    for(let j=p-left;j<=p+right;j++) {
      if(j===p) continue;
      if(!validCandle(candles[j])) { isHigh=false; isLow=false; break; }
      // Strict comparisons avoid ambiguous equal-high/equal-low pivots.
      if(candles[j].high >= candidate.high) isHigh=false;
      if(candles[j].low <= candidate.low) isLow=false;
    }
    if(isHigh) highs.push({index:p,confirmedAt:p+right,epoch:candidate.epoch,price:candidate.high});
    if(isLow) lows.push({index:p,confirmedAt:p+right,epoch:candidate.epoch,price:candidate.low});
  }
  return {highs,lows};
}

function classifyStructure(pivots) {
  const hs=(pivots?.highs||[]), ls=(pivots?.lows||[]);
  if(hs.length<2 || ls.length<2) return "UNKNOWN";
  const h1=hs.at(-2),h2=hs.at(-1),l1=ls.at(-2),l2=ls.at(-1);
  if(h2.price>h1.price && l2.price>l1.price) return "BULLISH";
  if(h2.price<h1.price && l2.price<l1.price) return "BEARISH";
  return "RANGE";
}

function structureAt(candles,index,options={}) {
  if(!Array.isArray(candles) || !Number.isInteger(index) || index<0 || index>=candles.length)
    return {bias:"UNKNOWN",event:"UNKNOWN",highs:[],lows:[]};
  const left=options.left??3,right=options.right??3;
  const current=candles[index];
  if(!validCandle(current)) return {bias:"UNKNOWN",event:"UNKNOWN",highs:[],lows:[]};
  const pivots=confirmedPivots(candles,index,left,right);
  const bias=classifyStructure(pivots);
  const lastHigh=pivots.highs.at(-1),lastLow=pivots.lows.at(-1);
  let event="NONE";
  if(lastHigh && current.close>lastHigh.price) {
    event=bias==="BEARISH"?"BULLISH_CHOCH":"BULLISH_BOS";
  } else if(lastLow && current.close<lastLow.price) {
    event=bias==="BULLISH"?"BEARISH_CHOCH":"BEARISH_BOS";
  }
  return {bias,event,lastHigh:lastHigh||null,lastLow:lastLow||null,
    highs:pivots.highs,lows:pivots.lows,confirmedThrough:index};
}

module.exports={validCandle,confirmedPivots,classifyStructure,structureAt};

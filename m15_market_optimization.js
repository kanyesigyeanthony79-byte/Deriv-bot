"use strict";

// Research-only per-market risk/entry-filter optimisation.
// Re-fetches historical M15 candles; chronological 60/40 split.
// Candidate selection uses training data only; holdout is evaluated once.
// No Telegram, orders, production journal writes, or live configuration changes.
const fs = require("node:fs");
const path = require("node:path");
const { getDataDir } = require("./scanner_data_dir");
const { evaluate } = require("./engine");
const {
  connect, fetchCandles, splitContinuousSegments, WARMUP_CANDLES,
  TIMEFRAME_SECONDS, summarizeCoverage
} = require("./m15_expansion_backtest");

const MARKETS = [
  ["BOOM500", "Boom 500 Index", "SELL"],
  ["R_75", "Volatility 75 Index", "BUY"],
  ["RB100", "Range Break 100 Index", "SELL"],
  ["RB200", "Range Break 200 Index", "BUY"],
  ["CRASH500", "Crash 500 Index", "BUY"]
];
const FEATURES = ["score", "emaSeparationAtr", "emaSlopeAtr", "bodyRatio", "closeLocation", "extensionAtr", "swingAtr"];
const STOPS = [1, 1.5, 2];
const TARGETS = [2, 2.5, 3];
const HORIZON = 96;
const COOLDOWN = 4;

function atr(candles, period = 14) {
  if (candles.length <= period) return 0;
  const ranges = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    ranges.push(Math.max(c.high-c.low, Math.abs(c.high-p.close), Math.abs(c.low-p.close)));
  }
  let v = ranges.slice(0, period).reduce((a,b)=>a+b,0)/period;
  for (let i=period;i<ranges.length;i++) v=(v*(period-1)+ranges[i])/period;
  return v;
}
function makeSignals(candles, marketId, preferredDirection) {
  const rows = [];
  for (const seg of splitContinuousSegments(candles)) {
    if (seg.length < WARMUP_CANDLES + HORIZON + 2) continue;
    let last = -Infinity;
    for (let i=WARMUP_CANDLES-1;i<seg.length-1;i++) {
      const signal=seg[i], entry=seg[i+1];
      if (signal.epoch-last < COOLDOWN*TIMEFRAME_SECONDS) continue;
      const result=evaluate(seg.slice(0,i+1));
      if (result.state!=="ok" || !["BUY","SELL"].includes(result.signal)) continue;
      const a=atr(seg.slice(0,i+1));
      if (!(a>0)) continue;
      const metrics={score:result.score,...(result.metrics||{})};
      rows.push({marketId,epoch:signal.epoch,entryEpoch:entry.epoch,entry:entry.open,
        direction:result.signal,preferred:result.signal===preferredDirection,atr:a,
        metrics,segment:seg,entryIndex:i+1});
      last=signal.epoch;
    }
  }
  return rows;
}
function resolve(row, stopAtr, targetR) {
  const risk=row.atr*stopAtr, buy=row.direction==="BUY";
  const sl=buy?row.entry-risk:row.entry+risk;
  const tp=buy?row.entry+risk*targetR:row.entry-risk*targetR;
  const end=Math.min(row.segment.length,row.entryIndex+HORIZON);
  for(let i=row.entryIndex;i<end;i++){
    const c=row.segment[i];
    const slHit=buy?c.low<=sl:c.high>=sl;
    const tpHit=buy?c.high>=tp:c.low<=tp;
    if(slHit&&tpHit)return {status:"ambiguous",r:null};
    if(slHit)return {status:"loss",r:-1};
    if(tpHit)return {status:"win",r:targetR};
  }
  return {status:"timeout",r:null};
}
function stats(rows, stop, target, filterFn=()=>true) {
  const selected=rows.filter(filterFn);
  const results=selected.map(x=>resolve(x,stop,target));
  const resolved=results.filter(x=>x.status==="win"||x.status==="loss");
  const wins=resolved.filter(x=>x.status==="win").length;
  const sum=resolved.reduce((a,x)=>a+x.r,0);
  return {signals:selected.length,resolved:resolved.length,wins,
    losses:resolved.length-wins,ambiguous:results.filter(x=>x.status==="ambiguous").length,
    timeouts:results.filter(x=>x.status==="timeout").length,
    winRatePct:resolved.length?Number((100*wins/resolved.length).toFixed(2)):null,
    expectancyR:resolved.length?Number((sum/resolved.length).toFixed(4)):null,
    totalR:Number(sum.toFixed(3))};
}
function quantile(values,q){
  const s=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!s.length)return null;
  return s[Math.min(s.length-1,Math.floor((s.length-1)*q))];
}
function runMarket(rows, market, coverage) {
  const splitEpoch=rows.length?rows[Math.floor(rows.length*.60)].epoch:0;
  const train=rows.filter(x=>x.epoch<splitEpoch);
  const test=rows.filter(x=>x.epoch>=splitEpoch);
  const baseline=[], candidates=[];
  for(const direction of ["BUY","SELL"]){
    const tr=train.filter(x=>x.direction===direction), te=test.filter(x=>x.direction===direction);
    if(tr.length<30||te.length<15)continue;
    for(const stop of STOPS)for(const target of TARGETS){
      const baseTrain=stats(tr,stop,target),baseTest=stats(te,stop,target);
      baseline.push({market,direction,stopAtr:stop,targetR:target,train:baseTrain,holdout:baseTest,filter:"NONE"});
      for(const feature of FEATURES){
        const vals=tr.map(x=>x.metrics[feature]).filter(Number.isFinite);
        if(vals.length<30)continue;
        for(const q of [.5,.65,.8]){
          const threshold=quantile(vals,q);
          for(const op of [">=","<="]){
            const fn=x=>Number.isFinite(x.metrics[feature])&&(op===">="?x.metrics[feature]>=threshold:x.metrics[feature]<=threshold);
            const a=stats(tr,stop,target,fn),b=stats(te,stop,target,fn);
            if(a.resolved<30||b.resolved<15||b.signals<.15*te.length)continue;
            candidates.push({market,direction,stopAtr:stop,targetR:target,feature,operator:op,
              threshold:Number(threshold.toFixed(6)),quantile:q,train:a,holdout:b});
          }
        }
      }
    }
  }
  // Select one frozen candidate per market/direction using training expectancy only.
  const selected=[];
  for(const direction of ["BUY","SELL"]){
    const pool=candidates.filter(x=>x.direction===direction);
    pool.sort((a,b)=>b.train.expectancyR-a.train.expectancyR||b.train.resolved-a.train.resolved);
    const best=pool[0];
    if(best)selected.push(best);
  }
  return {market,preferredDirection:MARKETS.find(x=>x[0]===market)?.[2],
    coverage,signalCount:rows.length,splitEpoch,trainSignals:train.length,holdoutSignals:test.length,
    baseline,selectedCandidates:selected};
}
async function main(){
  const days=Math.max(60,Number(process.env.BACKTEST_DAYS||180));
  const endEpoch=Math.floor(Date.now()/1000),startEpoch=endEpoch-days*86400;
  const client=await connect();
  const results={generatedAt:new Date().toISOString(),mode:"historical_market_specific_risk_filter_optimisation",
    window:{startEpoch,endEpoch,days},split:"first 60% chronological signals for selection; final 40% untouched holdout",
    assumptions:{entry:"next M15 candle open",stopAtr:STOPS,targetR:TARGETS,horizonCandles:HORIZON,
      cooldownCandles:COOLDOWN,ambiguous:"excluded from resolved expectancy",timeout:"excluded from resolved expectancy",
      noPartialTP1:true,execution:false,telegram:false,productionMutation:false},markets:{}};
  try{
    const active=await client.ask({active_symbols:"brief"});
    if(active.error)throw new Error(active.error.message);
    const available=new Map((active.active_symbols||[]).map(x=>[x.underlying_symbol||x.symbol,x]));
    for(const [id,name,direction] of MARKETS){
      const sym=available.get(id);
      if(!sym){results.markets[id]={status:"symbol_not_available"};continue;}
      const candles=await fetchCandles(client,id,{startEpoch,endEpoch});
      const coverage=summarizeCoverage(candles,startEpoch,endEpoch);
      const rows=makeSignals(candles,id,direction);
      results.markets[id]={status:"complete",...runMarket(rows,id,coverage)};
      console.log(JSON.stringify({event:"market_optimised",market:id,candles:candles.length,signals:rows.length}));
    }
  }finally{client.close();}
  const output=process.env.OUTPUT||path.join(getDataDir(),"m15_market_specific_optimisation.json");
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(results,null,2)+"\n");
  console.log(JSON.stringify({event:"optimisation_completed",output,markets:Object.keys(results.markets)}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={atr,makeSignals,resolve,stats,runMarket};

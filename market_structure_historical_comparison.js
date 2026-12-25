"use strict";

// Research-only comparison: EMA baseline versus an M15 market-structure confirmation.
// Decisions use only M15 candles fully closed by the corresponding H1 signal close.
// This script never writes to production, sends Telegram alerts, or places trades.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const baseline=require("./five_market_historical_backtest");
const {structureAt}=require("./market_structure_shadow");

const TARGETS=[
 ["R_10","Volatility 10 Index"],["R_25","Volatility 25 Index"],
 ["R_50","Volatility 50 Index"],["R_75","Volatility 75 Index"],
 ["JD100","Jump 100 Index"],["JD50","Jump 50 Index"]
];
const TF={M15:900,H1:3600},PAGE=1000,GAP=12000,RETRIES=5;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){
 const map=new Map();
 for(const x of rows||[]){
  const c={epoch:Number(x.epoch),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))map.set(c.epoch,c);
 }
 return [...map.values()].sort((a,b)=>a.epoch-b.epoch);
}
async function history(client,symbol,granularity,start,end,clock){
 const all=[];let cursor=end;
 while(cursor>start){
  const wait=GAP-(Date.now()-clock.last);if(wait>0)await sleep(wait);
  let reply,err;
  for(let n=0;n<=RETRIES;n++){
   try{
    clock.last=Date.now();
    reply=await client.ask({ticks_history:symbol,end:cursor,count:PAGE,adjust_start_time:1,granularity,style:"candles"});
    if(!reply.error)break;
    err=new Error(reply.error.message||"history error");
   }catch(e){err=e;}
   if(!/rate limit|ticks_history_expensive/i.test(String(err?.message)))throw err;
   if(n===RETRIES)throw err;
   await sleep(15000*(n+1));
  }
  const batch=clean(reply.candles).filter(c=>c.epoch>=start&&c.epoch<=cursor);
  if(!batch.length)break;
  all.push(...batch);
  const first=batch[0].epoch;if(first<=start)break;cursor=first-granularity;
 }
 return clean(all).filter(c=>c.epoch+granularity<=end);
}
function structureFilter(signals,m15){
 const selected=[],audit={unknown:0,range:0,bullish:0,bearish:0,eventAligned:0};
 for(const s of signals){
  const cutoff=s.epoch+TF.H1;
  const i=baseline.latestClosed(m15,TF.M15,cutoff);
  if(i<0){audit.unknown++;continue;}
  const state=structureAt(m15,i,{left:3,right:3});
  if(state.bias==="UNKNOWN"){audit.unknown++;continue;}
  if(state.bias==="RANGE")audit.range++;
  if(state.bias==="BULLISH")audit.bullish++;
  if(state.bias==="BEARISH")audit.bearish++;
  const biasMatch=(s.direction==="BUY"&&state.bias==="BULLISH")||(s.direction==="SELL"&&state.bias==="BEARISH");
  const eventMatch=(s.direction==="BUY"&&["BULLISH_BOS","BULLISH_CHOCH"].includes(state.event))||
                   (s.direction==="SELL"&&["BEARISH_BOS","BEARISH_CHOCH"].includes(state.event));
  if(biasMatch||eventMatch){selected.push(s);if(eventMatch)audit.eventAligned++;}
 }
 return {selected,audit};
}
function evaluate(signals,splitEpochs={}){
 const out={};
 for(const direction of ["BUY","SELL"]){
  const all=signals.filter(s=>s.direction===direction);
  const split=splitEpochs[direction]??(all.length?all[Math.floor(all.length*.6)].epoch:0);
  const train=all.filter(s=>s.epoch<split),hold=all.filter(s=>s.epoch>=split);
  out[direction]={signals:all.length,trainingSignals:train.length,holdoutSignals:hold.length,splitEpoch:split,grid:[]};
  for(const stop of [1,1.5,2])for(const target of [2,2.5,3]){
   out[direction].grid.push({stopAtr:stop,targetR:target,
    training:baseline.stats(train,stop,target),holdout:baseline.stats(hold,stop,target)});
  }
 }
 return out;
}
async function main(){
 const days=Math.max(365,Number(process.env.BACKTEST_DAYS||365));
 const end=Math.floor(Date.now()/1000),start=end-days*86400;
 const client=await connect(),clock={last:0};
 const report={generatedAt:new Date().toISOString(),mode:"historical_only_ema_vs_m15_structure_confirmation",
  window:{startEpoch:start,endEpoch:end,requestedDays:days},
  safeguards:{completedCandlesOnly:true,noLookahead:true,forwardTesting:false,telegram:false,execution:false,productionMutation:false},
  method:{baseline:"Existing D1/H4/H1 EMA swing rules, unchanged",structure:"M15 confirmed 3-left/3-right pivots; HH+HL/LH+LL bias; keep only signals aligned with structure bias or direction-matched BOS/CHoCH",entryAndExit:"Identical baseline entry, ATR stop/target grid and H1 resolution for both variants",split:"Chronological 60/40 per market and direction; identical baseline-derived split timestamp applied to both variants"},
  markets:{}};
 try{
  const active=await client.ask({active_symbols:"full"});
  if(active.error)throw new Error(active.error.message);
  const symbols=active.active_symbols||[];
  const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  for(const [key,name] of TARGETS){
   const found=symbols.find(x=>norm(x.underlying_symbol_name||x.display_name)===norm(name));
   if(!found){report.markets[key]={status:"symbol_not_found"};continue;}
   const symbol=found.underlying_symbol||found.symbol;
    const D1=await baselineHistory(client,symbol,86400,start,end,clock);
   const H4=await baselineHistory(client,symbol,14400,start,end,clock);
   const H1=await baselineHistory(client,symbol,3600,start,end,clock);
   const M15=await history(client,symbol,TF.M15,start,end,clock);
   const signals=baseline.buildSignals(D1,H4,H1);
   const filtered=structureFilter(signals,M15);
   const baselineEvaluation=evaluate(signals);
   const fixedSplits=Object.fromEntries(["BUY","SELL"].map(dir=>[dir,baselineEvaluation[dir].splitEpoch]));
   const structureEvaluation=evaluate(filtered.selected,fixedSplits);
   report.markets[key]={status:"complete",symbol,displayName:name,
    coverage:{D1:D1.length,H4:H4.length,H1:H1.length,M15:M15.length,
     m15FirstEpoch:M15[0]?.epoch??null,m15LastEpoch:M15.at(-1)?.epoch??null},
    baseline:{signalCount:signals.length,byDirection:baselineEvaluation},
    structureConfirmed:{signalCount:filtered.selected.length,audit:filtered.audit,byDirection:structureEvaluation}};
   console.log(JSON.stringify({event:"structure_comparison_market_complete",market:key,baseline:signals.length,confirmed:filtered.selected.length}));
  }
 }finally{client.close();}
 const output=process.env.OUTPUT||path.join(getDataDir(),"ema_vs_market_structure_report.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"ema_vs_market_structure_complete",output,markets:Object.keys(report.markets)}));
}
// Baseline's original history function is private; mirror its exact API request and pacing here.
async function baselineHistory(client,symbol,granularity,start,end,clock){
 return history(client,symbol,granularity,start,end,clock);
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={clean,history,structureFilter,evaluate};

"use strict";
// Historical-only SELL strategy comparison for JD75 and JD100.
// No subscriptions, forward testing, alerts, orders, or production writes.
const {connect}=require("./m15_expansion_backtest");
const fs=require("node:fs");
const path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const SYMBOLS=[["JD75","JD75"],["JD100","JD100"]];
const TF=3600, PAGE=1000, GAP=5000, ATR_N=14, HORIZON=48;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){const m=new Map();for(const x of rows||[]){const c={epoch:+x.epoch,open:+x.open,high:+x.high,low:+x.low,close:+x.close};if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);}return [...m.values()].sort((a,b)=>a.epoch-b.epoch);}
async function history(client,symbol,start,end,clock){
 const all=[];
 const diagnostics={requests:0,emptyResponses:0,oldestReturnedEpoch:null,firstEmptyCursor:null,outOfRangeCandles:0,misalignedCandles:0,stopReason:"requested_start_not_reached",pageSize:PAGE};
 let cursor=end;
 while(cursor>start){
  const wait=GAP-(Date.now()-clock.last);if(wait>0)await sleep(wait);
  let reply,err;
  const payload={ticks_history:symbol,end:String(cursor),count:PAGE,granularity:TF,style:"candles"};
  for(let n=0;n<6;n++){
   try{
    clock.last=Date.now();diagnostics.requests++;
    reply=await client.ask(payload);
    if(!reply.error)break;
    err=new Error(reply.error.message||"history error");
   }catch(e){err=e;}
   if(!/rate limit|ticks_history_expensive/i.test(String(err?.message))){
    throw new Error(`${err?.message||"history request failed"}; payload=${JSON.stringify(payload)}`);
   }
   if(n===5)throw new Error(`${err?.message||"history rate limit"}; payload=${JSON.stringify(payload)}`);
   await sleep(12000*(n+1));
  }
  const raw=clean(reply.candles);
  const inRange=raw.filter(c=>c.epoch>=start&&c.epoch<=cursor&&c.epoch+TF<=end);
  diagnostics.outOfRangeCandles+=raw.length-inRange.length;
  diagnostics.misalignedCandles+=inRange.filter(c=>c.epoch%TF!==0).length;
  const batch=inRange.filter(c=>c.epoch%TF===0);
  if(!batch.length){
   diagnostics.emptyResponses++;
   diagnostics.firstEmptyCursor=cursor;
   diagnostics.stopReason="no_aligned_in_range_candles_before_requested_start";
   break;
  }
  all.push(...batch);
  const first=batch[0].epoch;
  diagnostics.oldestReturnedEpoch=diagnostics.oldestReturnedEpoch===null?first:Math.min(diagnostics.oldestReturnedEpoch,first);
  if(first<=start){diagnostics.stopReason="requested_start_reached";break;}
  cursor=first-1;
 }
 const result=clean(all).filter(c=>c.epoch>=start&&c.epoch%TF===0&&c.epoch+TF<=end);
 const deltas=[];
 for(let i=1;i<result.length;i++)deltas.push(result[i].epoch-result[i-1].epoch);
 diagnostics.returnedCandles=result.length;
 diagnostics.firstReturnedEpoch=result[0]?.epoch??null;
 diagnostics.lastReturnedEpoch=result.at(-1)?.epoch??null;
 diagnostics.expectedCandles=result.length&&result.length>1?Math.floor((result.at(-1).epoch-result[0].epoch)/TF)+1:result.length;
 diagnostics.missingH1Slots=deltas.reduce((n,d)=>n+Math.max(0,Math.round(d/TF)-1),0);
 diagnostics.longIntervals=deltas.filter(d=>d>TF).length;
 diagnostics.shortIntervals=deltas.filter(d=>d<TF).length;
 diagnostics.nonHourlyIntervals=deltas.filter(d=>d!==TF).length;
 diagnostics.continuityComplete=diagnostics.missingH1Slots===0&&diagnostics.shortIntervals===0;
 diagnostics.excessCandles=result.length-diagnostics.expectedCandles;
 const histogram={};for(const d of deltas)histogram[d]=(histogram[d]||0)+1;
 diagnostics.intervalHistogram=Object.fromEntries(Object.entries(histogram).sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,8));
 return Object.assign(result,{historyDiagnostics:diagnostics});
}
function ema(v,p,end){if(end+1<p)return null;const k=2/(p+1);let x=v.slice(end+1-p,end+1).reduce((a,b)=>a+b,0)/p;return x;}
function emaSeries(v,p){const out=Array(v.length).fill(null),k=2/(p+1);if(v.length<p)return out;let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p;out[p-1]=x;for(let i=p;i<v.length;i++){x=v[i]*k+x*(1-k);out[i]=x;}return out;}
function indicators(c){
 const close=c.map(x=>x.close),e9=emaSeries(close,9),e20=emaSeries(close,20),e50=emaSeries(close,50),e100=emaSeries(close,100),atr=Array(c.length).fill(null);let tr=[];
 for(let i=0;i<c.length;i++){tr[i]=i?Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)):c[i].high-c[i].low;}
 for(let i=ATR_N;i<c.length;i++)atr[i]=tr.slice(i-ATR_N+1,i+1).reduce((a,b)=>a+b,0)/ATR_N;
 return {close,e9,e20,e50,e100,atr};
}
function makeSignals(c,market){
 const z=indicators(c),families=market==="JD75"
 ?["reversal","pullback_recovery","breakout_retest","failed_breakout_reclaim","deep_sweep_structure_reversal"]
 :["momentum_continuation","ema_pullback","breakout_confirmation","trend_pullback_hold","shallow_pullback_continuation","momentum_expansion"];
 const all=[];
 for(const family of families){
  const out=[];let last=-Infinity;
  for(let i=110;i<c.length-1;i++){
   if(c[i].epoch-last<12*TF||!z.atr[i]||!z.e100[i])continue;
   const p=c[i-1],x=c[i],bull=x.close<x.open;
   const priorSupport=Math.min(...c.slice(i-20,i).map(v=>v.low));
   const priorResistance=Math.max(...c.slice(i-20,i).map(v=>v.high));
   const recent3High=Math.min(...c.slice(i-3,i).map(v=>v.low));
   const prior2High=Math.min(c[i-1].low,c[i-2].low);
   const up=z.e20[i]<z.e50[i]&&z.e50[i]<z.e100[i];
   const down=z.e20[i]>z.e50[i]&&z.e50[i]>z.e100[i];
   const e20Rising=Number.isFinite(z.e20[i-5])&&z.e20[i]<z.e20[i-5];
   let hit=false;
   if(market==="JD75"){
    if(family==="reversal")hit=down&&x.high>Math.max(...c.slice(i-5,i).map(v=>v.high))&&x.close<p.low&&bull;
    if(family==="pullback_recovery")hit=up&&x.high>=z.e20[i]&&x.close<z.e20[i]&&x.close<p.low&&bull;
    if(family==="breakout_retest")hit=up&&p.high>=z.e20[i-1]&&p.close<z.e20[i-1]&&x.close<Math.min(...c.slice(i-10,i).map(v=>v.low))&&bull;
    // Bearish failed-upside-break rejection: sweep the prior 20-bar resistance, then close back below it and the prior candle low.
    if(family==="failed_breakout_reclaim")hit=x.high>priorResistance&&x.close<priorResistance&&x.close<p.low&&bull&&z.atr[i]>0;
    // Require a sweep of a deeper 10-bar low, then a decisive 3-bar structure reclaim.
    if(family==="deep_sweep_structure_reversal")hit=down&&x.high>Math.max(...c.slice(i-10,i).map(v=>v.high))&&x.close<recent3High&&bull&&(x.open-x.close)>=0.35*z.atr[i];
   }else{
    if(family==="momentum_continuation")hit=up&&z.e9[i]>z.e20[i]&&z.e9[i]<z.e9[i-3]&&x.close<p.low&&bull;
    if(family==="ema_pullback")hit=up&&x.high>=z.e20[i]&&x.close<z.e20[i]&&x.close<p.low&&bull;
    if(family==="breakout_confirmation"){
     const recent=z.atr.slice(Math.max(0,i-50),i).filter(Number.isFinite).sort((a,b)=>a-b);
     const median=recent.length?recent[Math.floor(recent.length/2)]:null;
     hit=up&&x.close<priorSupport&&bull&&median!==null&&z.atr[i]>=median;
    }
    // Trend must remain aligned; pullback may test EMA20 but cannot close below EMA50.
    if(family==="trend_pullback_hold")hit=up&&e20Rising&&x.low<=z.e20[i]+0.25*z.atr[i]&&x.close>z.e20[i]&&x.close<p.low&&x.close>z.e50[i]&&bull;
    // A shallow three-bar bullish pause resolves downward with a close below the prior two-bar lows.
    if(family==="shallow_pullback_continuation"){
     const pause=c.slice(i-3,i).filter(v=>v.close>v.open).length>=2;
     hit=up&&e20Rising&&pause&&x.close<prior2High&&x.close<z.e20[i]&&bull;
    }
    // Fresh 20-bar range expansion with a large body and above-median ATR.
    if(family==="momentum_expansion"){
     const recent=z.atr.slice(Math.max(0,i-50),i).filter(Number.isFinite).sort((a,b)=>a-b);
     const median=recent.length?recent[Math.floor(recent.length/2)]:null;
     hit=up&&x.close<priorSupport&&bull&&(x.open-x.close)>=0.8*z.atr[i]&&median!==null&&z.atr[i]>=median;
    }
   }
   if(hit){out.push({family,epoch:x.epoch,entry:c[i+1].open,atr:z.atr[i],index:i+1,candles:c});last=x.epoch;}
  }
  all.push(...out);
 }
 return all.sort((a,b)=>a.epoch-b.epoch||a.family.localeCompare(b.family));
}
function outcome(s){
 const sl=s.entry+1.5*s.atr,tp=s.entry-3*s.atr;
 for(let i=s.index;i<Math.min(s.candles.length,s.index+HORIZON);i++){const x=s.candles[i],a=x.high>=sl,b=x.low<=tp;if(a&&b)return "AMBIGUOUS";if(a)return "LOSS";if(b)return "WIN";}
 return "TIMEOUT";
}
function stats(rows){
 const o=rows.map(s=>outcome(s)),r=o.filter(x=>x==="WIN"||x==="LOSS"),w=r.filter(x=>x==="WIN").length,l=r.length-w;
 return {signals:rows.length,resolved:r.length,wins:w,losses:l,winRatePct:r.length?+(100*w/r.length).toFixed(2):null,expectancyR:r.length?+((w*2-l)/r.length).toFixed(3):null,ambiguous:o.filter(x=>x==="AMBIGUOUS").length,timeouts:o.filter(x=>x==="TIMEOUT").length};
}
function outcomeVariant(s,stopAtr,targetR,horizon=HORIZON){
 const sl=s.entry+stopAtr*s.atr,tp=s.entry-stopAtr*targetR*s.atr;
 for(let i=s.index;i<Math.min(s.candles.length,s.index+horizon);i++){
  const x=s.candles[i],a=x.high>=sl,b=x.low<=tp;
  if(a&&b)return "AMBIGUOUS";
  if(a)return "LOSS";
  if(b)return "WIN";
 }
 return "TIMEOUT";
}
function statsVariant(rows,stopAtr,targetR){
 const o=rows.map(s=>outcomeVariant(s,stopAtr,targetR)),r=o.filter(x=>x==="WIN"||x==="LOSS"),w=r.filter(x=>x==="WIN").length,l=r.length-w;
 return {signals:rows.length,resolved:r.length,wins:w,losses:l,winRatePct:r.length?+(100*w/r.length).toFixed(2):null,expectancyR:r.length?+((w*targetR-l)/r.length).toFixed(3):null,ambiguous:o.filter(x=>x==="AMBIGUOUS").length,timeouts:o.filter(x=>x==="TIMEOUT").length};
}
async function main(){
 const requestedDays=Number(process.env.BACKTEST_DAYS||730),days=Number.isFinite(requestedDays)?Math.max(365,Math.min(1460,requestedDays)):730,end=Math.floor(Date.now()/1000/TF)*TF,start=end-days*86400,client=await connect(),clock={last:0};
 const report={generatedAt:new Date().toISOString(),mode:"historical_only_jd75_jd100_sell_strategy_comparison",requestedDays:days,ruleSet:{entry:"completed H1 candle; enter next H1 open",stop:"1.5 ATR",target:"2R",holdingLimitH1:48,cooldownH1:12,splits:"calendar-time 50% train / 25% validation / 25% final holdout",sameCandleConflict:"ambiguous, excluded",forwardTesting:false,telegram:false,execution:false,productionMutation:false},markets:{}};
 try{
  const a=await client.ask({active_symbols:"full"});if(a.error)throw new Error(a.error.message);
  const active=a.active_symbols||[];
  for(const [key,needle] of SYMBOLS){
   const found=active.find(s=>String(s.underlying_symbol_name||s.display_name||"").toLowerCase().replace(/[^a-z0-9]/g,"")=== (key==="JD75"?"jump75index":"jump100index"));
   if(!found){report.markets[key]={status:"symbol_not_found"};continue;}
   const symbol=found.underlying_symbol||found.symbol,c=await history(client,symbol,start,end,clock),signals=makeSignals(c,key);
   const first=c[0]?.epoch??null,last=c.at(-1)?.epoch??null,span=last!==null&&first!==null?last-first:0;
   const bounds=[first,first+span*.5,first+span*.75,last+TF],families=key==="JD75"?["reversal","pullback_recovery","breakout_retest","failed_breakout_reclaim","deep_sweep_structure_reversal"]:["momentum_continuation","ema_pullback","breakout_confirmation","trend_pullback_hold","shallow_pullback_continuation","momentum_expansion"];
   const results={};
   const exitSensitivity={};
   for(const f of families){
    const ss=signals.filter(s=>s.family===f);
    const parts={train:ss.filter(s=>s.epoch<bounds[1]),validation:ss.filter(s=>s.epoch>=bounds[1]&&s.epoch<bounds[2]),holdout:ss.filter(s=>s.epoch>=bounds[2])};
    results[f]={train:stats(parts.train),validation:stats(parts.validation),holdout:stats(parts.holdout)};
    exitSensitivity[f]={};
    for(const stopAtr of [1,1.5,2]){
     for(const targetR of [1,1.5,2]){
      const key=`SL${stopAtr}ATR_TP${targetR}R`;
      exitSensitivity[f][key]={train:statsVariant(parts.train,stopAtr,targetR),validation:statsVariant(parts.validation,stopAtr,targetR),holdout:statsVariant(parts.holdout,stopAtr,targetR)};
     }
    }
   }
   const requestedStartEpoch=Math.ceil(start/TF)*TF,availableStartEpoch=c.historyDiagnostics?.oldestReturnedEpoch??first,effectiveStartEpoch=Math.max(requestedStartEpoch,availableStartEpoch??requestedStartEpoch),expectedStartEpoch=effectiveStartEpoch,expectedLastEpoch=Math.floor((end-TF)/TF)*TF,expectedCandles=Math.max(0,Math.floor((expectedLastEpoch-expectedStartEpoch)/TF)+1),requestedExpectedCandles=Math.max(0,Math.floor((expectedLastEpoch-requestedStartEpoch)/TF)+1),preAvailableSlots=Math.max(0,Math.floor((effectiveStartEpoch-requestedStartEpoch)/TF)),returnedEpochs=new Set(c.map(row=>row.epoch)),missingExpectedSlots=[];for(let epoch=expectedStartEpoch;epoch<=expectedLastEpoch;epoch+=TF){if(!returnedEpochs.has(epoch))missingExpectedSlots.push(epoch);}const missingExpectedCount=missingExpectedSlots.length,coveragePct=expectedCandles?+(100*(expectedCandles-missingExpectedCount)/expectedCandles).toFixed(2):null,requestedWindowMissingSlots=preAvailableSlots+missingExpectedCount,requestedWindowCoveragePct=requestedExpectedCandles?+(100*(requestedExpectedCandles-requestedWindowMissingSlots)/requestedExpectedCandles).toFixed(2):null,continuityComplete=Boolean(c.historyDiagnostics?.continuityComplete),firstBoundaryComplete=first===expectedStartEpoch,lastBoundaryComplete=last===expectedLastEpoch,coverageComplete=expectedCandles>0&&missingExpectedCount===0&&continuityComplete&&firstBoundaryComplete&&lastBoundaryComplete,requestedWindowComplete=requestedWindowMissingSlots===0&&continuityComplete&&first===requestedStartEpoch&&lastBoundaryComplete,status=!c.length?"data_unavailable":!coverageComplete?"incomplete_history":requestedWindowComplete?"complete":requestedWindowCoveragePct>=99?"complete_available_history":"insufficient_requested_history";report.markets[key]={status,displayName:found.underlying_symbol_name||found.display_name,symbol,candles:c.length,coverage:{firstEpoch:first,lastEpoch:last,actualDays:+(span/86400).toFixed(1),requestedDays:days,requestedStartEpoch,effectiveStartEpoch,expectedStartEpoch,expectedLastEpoch,expectedCandles,requestedExpectedCandles,returnedCandles:c.length,preAvailableSlots,requestedWindowMissingSlots,requestedWindowCoveragePct,requestedWindowComplete,missingExpectedCount,missingExpectedFirstEpoch:missingExpectedSlots[0]??null,missingExpectedLastEpoch:missingExpectedSlots.at(-1)??null,firstBoundaryComplete,lastBoundaryComplete,coveragePct,coverageComplete,continuityComplete,missingH1Slots:c.historyDiagnostics?.missingH1Slots??null,shortIntervals:c.historyDiagnostics?.shortIntervals??null,excessCandles:c.historyDiagnostics?.excessCandles??null,shortfallDays:+Math.max(0,days-span/86400).toFixed(1)},historyDiagnostics:c.historyDiagnostics||null,signalCount:signals.length,strategies:results,exitSensitivity};
  }
 }finally{client.close();}
 const out=process.env.OUTPUT||path.join(getDataDir(),"jd75_jd100_sell_strategy_report.json");fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({event:"sell_strategy_study_complete",output:out,markets:report.markets}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

// Shared research primitives for isolated historical-only follow-up studies.
module.exports={connect,history,makeSignals,indicators,outcomeVariant,statsVariant,getDataDir};

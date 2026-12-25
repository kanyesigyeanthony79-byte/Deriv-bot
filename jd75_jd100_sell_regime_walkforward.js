"use strict";
// Regime-aware expanding walk-forward study. Historical H1 candles only.
const {connect,history,makeSignals,indicators,outcomeVariant,getDataDir}=require("./jd75_jd100_sell_strategy_study");
const fs=require("node:fs"),path=require("node:path");
const TF=3600, COST_R=0.05;
const MARKETS=[["JD75","jump75index",["failed_breakout_reclaim","breakout_retest"]],["JD100","jump100index",["ema_pullback","breakout_confirmation"]]];
function percentileRank(values,x){const a=values.filter(Number.isFinite).sort((p,q)=>p-q);if(!a.length)return null;let n=0;for(const v of a)if(v<=x)n++;return n/a.length;}
function regimeAt(c,z,index){
 const i=index-1,atr=z.atr[i];if(i<205||!Number.isFinite(atr)||!Number.isFinite(z.e100[i]))return {valid:false};
 const bear= z.e20[i]<z.e50[i]&&z.e50[i]<z.e100[i]&&z.e20[i]<z.e20[i-5]&&z.e50[i]<z.e50[i-5];
 const separation=Math.abs(z.e20[i]-z.e50[i])/atr;
 const range=separation<0.25;
 const rank=percentileRank(z.atr.slice(i-199,i+1),atr);
 const volatility=rank===null?"unknown":rank<.33?"low":rank>.67?"high":"mid";
 return {valid:true,bearTrend:bear,range,volatility,atrPercentile:+rank.toFixed(3)};
}
function summarize(rows){
 const byFold={};let wins=0,losses=0,ambiguous=0,timeouts=0;
 for(const r of rows){
  const o=outcomeVariant(r.signal,1.5,2);
  if(o==="WIN")wins++;else if(o==="LOSS")losses++;else if(o==="AMBIGUOUS")ambiguous++;else timeouts++;
  const k=r.fold;if(!byFold[k])byFold[k]={signals:0,wins:0,losses:0,ambiguous:0,timeouts:0};
  byFold[k].signals++;
  if(o==="WIN")byFold[k].wins++;else if(o==="LOSS")byFold[k].losses++;else if(o==="AMBIGUOUS")byFold[k].ambiguous++;else byFold[k].timeouts++;
 }
 const resolved=wins+losses,wr=resolved?100*wins/resolved:null,exp=resolved?(wins*2-losses)/resolved:null;
 let positiveFoldR=0,maxPositiveFoldR=0;
 for(const v of Object.values(byFold)){
  const n=v.wins+v.losses;v.resolved=n;v.winRatePct=n?+(100*v.wins/n).toFixed(2):null;
  v.grossNetR=v.wins*2-v.losses;v.netAfterCostR=+(v.grossNetR-v.signals*COST_R).toFixed(3);
  positiveFoldR+=Math.max(0,v.grossNetR);maxPositiveFoldR=Math.max(maxPositiveFoldR,Math.max(0,v.grossNetR));
 }
 const concentration=positiveFoldR?maxPositiveFoldR/positiveFoldR:null;
 const stable=concentration===null||concentration<=0.5;
 const qualified=resolved>=50&&wr>=50&&exp-COST_R>0&&stable;
 return {signals:rows.length,resolved,wins,losses,winRatePct:wr===null?null:+wr.toFixed(2),expectancyR:exp===null?null:+exp.toFixed(3),expectancyAfterCostR:exp===null?null:+(exp-COST_R).toFixed(3),ambiguous,timeouts,foldPerformance:byFold,largestPositiveFoldShare:concentration===null?null:+concentration.toFixed(3),qualification:resolved<50?"INCONCLUSIVE_LT_50_RESOLVED":qualified?"CANDIDATE_REQUIRES_INDEPENDENT_REPLICATION":"NOT_QUALIFIED"};
}
async function main(){
 const requested=Number(process.env.BACKTEST_DAYS||730),days=Math.max(365,Math.min(1460,Number.isFinite(requested)?requested:730));
 const end=Math.floor(Date.now()/1000/TF)*TF,start=end-days*86400,client=await connect(),clock={last:0};
 const report={generatedAt:new Date().toISOString(),mode:"historical_regime_expanding_walk_forward",requestedDays:days,method:{timeframe:"H1 completed candles",entry:"next H1 open",stop:"1.5 ATR",target:"2R",holdingLimitH1:48,cooldownH1:12,folds:"first 40% warm-up; four consecutive 15% out-of-sample blocks",regimes:"bear trend = EMA20 < EMA50 < EMA100 and EMA20/EMA50 falling over five bars; range = EMA20/EMA50 separation < 0.25 ATR; volatility = trailing 200-bar ATR percentile thirds",costAllowanceR:COST_R,selection:"No parameter fitting or threshold optimization; all reported folds are out-of-sample after warm-up",forwardTesting:false,telegram:false,execution:false,productionMutation:false},markets:{}};
 try{
  const activeReply=await client.ask({active_symbols:"full"});if(activeReply.error)throw new Error(activeReply.error.message);
  const active=activeReply.active_symbols||[];
  for(const [market,needle,families] of MARKETS){
   const found=active.find(s=>String(s.underlying_symbol_name||s.display_name||"").toLowerCase().replace(/[^a-z0-9]/g,"")===needle);
   if(!found){report.markets[market]={status:"symbol_not_found"};continue;}
   const symbol=found.underlying_symbol||found.symbol,c=await history(client,symbol,start,end,clock);
   const span=c.length>1?c.at(-1).epoch-c[0].epoch:0,bounds=[0.40,0.55,0.70,0.85,1.000001].map(p=>c[0]?.epoch+span*p);
   const z=indicators(c),signals=makeSignals(c,market).filter(s=>families.includes(s.family));
   const buckets={raw:[],bearTrend:[],bearTrendMidHighVol:[],bearTrendLowVol:[],range:[]},byFamily={};
   for(const family of families)byFamily[family]={raw:[],bearTrend:[],bearTrendMidHighVol:[],bearTrendLowVol:[],range:[]};
   for(const signal of signals){
    const fold=bounds.findIndex((b,i)=>i>0&&signal.epoch>=bounds[i-1]&&signal.epoch<bounds[i]);
    if(fold<1)continue;
    const rg=regimeAt(c,z,signal.index);if(!rg.valid)continue;
    const row={signal,fold:"fold_"+fold};
    buckets.raw.push(row);byFamily[signal.family].raw.push(row);
    if(rg.bearTrend){buckets.bearTrend.push(row);byFamily[signal.family].bearTrend.push(row);
     if(rg.volatility==="low"){buckets.bearTrendLowVol.push(row);byFamily[signal.family].bearTrendLowVol.push(row);}
     else {buckets.bearTrendMidHighVol.push(row);byFamily[signal.family].bearTrendMidHighVol.push(row);}
    }
    if(rg.range){buckets.range.push(row);byFamily[signal.family].range.push(row);}
   }
   const results={};for(const [k,v] of Object.entries(buckets))results[k]=summarize(v);
   const familyResults={};for(const [f,groups] of Object.entries(byFamily)){familyResults[f]={};for(const [k,v] of Object.entries(groups))familyResults[f][k]=summarize(v);}
   const spanDays=span/86400,diag=c.historyDiagnostics||{},requestedStartEpoch=Math.ceil(start/TF)*TF,availableStartEpoch=diag.oldestReturnedEpoch??c[0]?.epoch??null,effectiveStartEpoch=Math.max(requestedStartEpoch,availableStartEpoch??requestedStartEpoch),expectedStartEpoch=effectiveStartEpoch,expectedLastEpoch=Math.floor((end-TF)/TF)*TF,expectedCandles=Math.max(0,Math.floor((expectedLastEpoch-expectedStartEpoch)/TF)+1),requestedExpectedCandles=Math.max(0,Math.floor((expectedLastEpoch-requestedStartEpoch)/TF)+1),preAvailableSlots=Math.max(0,Math.floor((effectiveStartEpoch-requestedStartEpoch)/TF)),returnedEpochs=new Set(c.map(row=>row.epoch)),missingExpectedSlots=[];for(let epoch=expectedStartEpoch;epoch<=expectedLastEpoch;epoch+=TF){if(!returnedEpochs.has(epoch))missingExpectedSlots.push(epoch);}const missingExpectedCount=missingExpectedSlots.length,coveragePct=expectedCandles?100*(expectedCandles-missingExpectedCount)/expectedCandles:0,requestedWindowMissingSlots=preAvailableSlots+missingExpectedCount,requestedWindowCoveragePct=requestedExpectedCandles?100*(requestedExpectedCandles-requestedWindowMissingSlots)/requestedExpectedCandles:0,firstBoundaryComplete=c[0]?.epoch===expectedStartEpoch,lastBoundaryComplete=c.at(-1)?.epoch===expectedLastEpoch,coverageComplete=expectedCandles>0&&missingExpectedCount===0&&!!diag.continuityComplete&&firstBoundaryComplete&&lastBoundaryComplete,requestedWindowComplete=requestedWindowMissingSlots===0&&!!diag.continuityComplete&&c[0]?.epoch===requestedStartEpoch&&lastBoundaryComplete,status=!c.length?"data_unavailable":!coverageComplete?"incomplete_history":requestedWindowComplete?"completed":requestedWindowCoveragePct>=99?"complete_available_history":"insufficient_requested_history";
   report.markets[market]={status,displayName:found.underlying_symbol_name||found.display_name,symbol,candles:c.length,coverage:{firstEpoch:c[0]?.epoch??null,lastEpoch:c.at(-1)?.epoch??null,actualDays:+spanDays.toFixed(1),requestedDays:days,requestedStartEpoch,effectiveStartEpoch,expectedStartEpoch,expectedLastEpoch,expectedCandles,requestedExpectedCandles,returnedCandles:c.length,preAvailableSlots,requestedWindowMissingSlots,requestedWindowCoveragePct:+requestedWindowCoveragePct.toFixed(2),requestedWindowComplete,missingExpectedCount,missingExpectedFirstEpoch:missingExpectedSlots[0]??null,missingExpectedLastEpoch:missingExpectedSlots.at(-1)??null,firstBoundaryComplete,lastBoundaryComplete,coveragePct:+coveragePct.toFixed(2),continuityComplete:!!diag.continuityComplete,missingH1Slots:diag.missingH1Slots??null,coverageComplete},candidateFamilies:families,aggregateOutOfSample:results,byFamily:familyResults,foldBoundariesEpoch:bounds.slice(1).map(x=>Math.floor(x)),signalCountBeforeWarmup:signals.length};
  }
 }finally{client.close();}
 const output=process.env.OUTPUT||path.join(getDataDir(),"jd75_jd100_sell_regime_walkforward.json");fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({event:"regime_walkforward_complete",output,markets:report.markets}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

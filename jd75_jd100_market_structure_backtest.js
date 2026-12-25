"use strict";
// Historical-only market-structure research for JD75/JD100 BUY.
// Accept only aligned, complete H1 candles; reject API boundary fragments.
// Confirmed pivots only: a pivot is usable after RIGHT bars have closed.
// No forward testing, alerts, orders, broker execution, or production writes.
const {connect}=require("./m15_expansion_backtest");
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const TF=3600,PAGE=1000,GAP=5000,ATR_N=14,HORIZON=48,LEFT=3,RIGHT=3;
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
function indicators(c){const atr=Array(c.length).fill(null),tr=[];for(let i=0;i<c.length;i++){tr[i]=i?Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)):c[i].high-c[i].low;if(i>=ATR_N)atr[i]=tr.slice(i-ATR_N+1,i+1).reduce((a,b)=>a+b,0)/ATR_N;}return {atr};}
function regimeIndicators(c){
 const n=c.length,atr=Array(n).fill(null),adx=Array(n).fill(null),ema50=Array(n).fill(null),tr=Array(n).fill(0),pdm=Array(n).fill(0),mdm=Array(n).fill(0);
 const alpha=2/51;
 for(let i=0;i<n;i++){
  tr[i]=i?Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)):c[i].high-c[i].low;
  if(i){const up=c[i].high-c[i-1].high,down=c[i-1].low-c[i].low;pdm[i]=up>down&&up>0?up:0;mdm[i]=down>up&&down>0?down:0;}
  ema50[i]=i===0?c[i].close:c[i].close*alpha+ema50[i-1]*(1-alpha);
 }
 let str=0,sp=0,sm=0,dx=[];
 for(let i=0;i<n;i++){
  if(i===ATR_N-1){str=tr.slice(0,ATR_N).reduce((a,b)=>a+b,0);sp=pdm.slice(0,ATR_N).reduce((a,b)=>a+b,0);sm=mdm.slice(0,ATR_N).reduce((a,b)=>a+b,0);}
  else if(i>=ATR_N){str=str-str/ATR_N+tr[i];sp=sp-sp/ATR_N+pdm[i];sm=sm-sm/ATR_N+mdm[i];}
  if(i>=ATR_N-1&&str>0){atr[i]=str/ATR_N;const plus=100*sp/str,minus=100*sm/str,sum=plus+minus;dx[i]=sum?100*Math.abs(plus-minus)/sum:0;}
  // Wilder ADX: seed with the first 14 valid DX observations, then use
  // the recursive Wilder smoothing formula (previous ADX * 13 + current DX) / 14.
  if(i===2*ATR_N-2){
   const seed=dx.slice(ATR_N-1,2*ATR_N-1);
   if(seed.length===ATR_N&&seed.every(Number.isFinite))adx[i]=seed.reduce((a,b)=>a+b,0)/ATR_N;
  }else if(i>2*ATR_N-2&&Number.isFinite(adx[i-1])&&Number.isFinite(dx[i])){
   adx[i]=(adx[i-1]*(ATR_N-1)+dx[i])/ATR_N;
  }
 }
 const volExpansion=Array(n).fill(false);
 for(let i=0;i<n;i++){const vals=atr.slice(Math.max(0,i-49),i+1).filter(Number.isFinite).sort((a,b)=>a-b);if(atr[i]&&vals.length>=25){const med=vals[Math.floor(vals.length/2)];volExpansion[i]=atr[i]>=med;}}
 const trendUp=Array(n).fill(false);
 for(let i=10;i<n;i++)trendUp[i]=ema50[i]>ema50[i-10];
 const strongTrend=adx.map(v=>Number.isFinite(v)&&v>=20);
 const strongTrend25=adx.map(v=>Number.isFinite(v)&&v>=25);
 return {atr,adx,trendUp,strongTrend,strongTrend25,volExpansion};
}
function filteredStats(rows, splitFn){
 const filters={
  baseline:()=>true,
  adx20:i=>i.strongTrend,
  adx25:i=>i.strongTrend25,
  ema50_rising:i=>i.trendUp,
  volatility_expansion:i=>i.volExpansion,
  adx20_and_ema50_rising:i=>i.strongTrend&&i.trendUp,
  adx20_and_volatility_expansion:i=>i.strongTrend&&i.volExpansion
 };
 const out={};
 for(const [name,keep] of Object.entries(filters)){
  const selected=name==="baseline"?rows:rows.filter(s=>keep(splitFn(s.index-1)));
  out[name]=stats(selected);
 }
 return out;
}
function structure(c){
 const n=c.length,z=indicators(c),reg=regimeIndicators(c),ph=Array(n).fill(null),pl=Array(n).fill(null);
 // A pivot at p is only published at p+RIGHT, so no future-bar leakage.
 for(let p=LEFT;p<n-RIGHT;p++){let hi=true,lo=true;for(let k=p-LEFT;k<=p+RIGHT;k++){if(k===p)continue;if(c[k].high>=c[p].high)hi=false;if(c[k].low<=c[p].low)lo=false;}if(hi)ph[p+RIGHT]={index:p,price:c[p].high};if(lo)pl[p+RIGHT]={index:p,price:c[p].low};}
 const signals={liquidity_sweep_reclaim:[],bullish_bos_retest:[],choch_displacement:[],sweep_bos_fvg_confluence:[]};
 let lastHigh=null,lastLow=null,brokenLevel=null,bosAt=-Infinity,trend="unknown";
 const cooldown={};for(const k of Object.keys(signals))cooldown[k]=-Infinity;
 for(let i=LEFT+RIGHT+2;i<n-1;i++){
  if(ph[i])lastHigh=ph[i];if(pl[i])lastLow=pl[i];
  const x=c[i],prev=c[i-1],a=z.atr[i];if(!a||!lastHigh||!lastLow)continue;
  const bullish=x.close>x.open,body=x.close-x.open,range=x.high-x.low;
  const swept= x.low<lastLow.price && x.close>lastLow.price && bullish;
  const bos=x.close>lastHigh.price && prev.close<=lastHigh.price && bullish;
  const displacement=bullish&&body>=0.8*a;
  const fvg=i>=2&&x.low>c[i-2].high;
  const emit=(name,stopLevel)=>{if(x.epoch-cooldown[name]>=12*TF){const entry=c[i+1].open,stop=Math.min(stopLevel,x.low)-0.1*a,risk=entry-stop;if(risk>0&&risk<=3*a){signals[name].push({family:name,epoch:x.epoch,entry,stopDistance:risk,atr:a,index:i+1,candles:c});cooldown[name]=x.epoch;}}};
  if(swept)emit("liquidity_sweep_reclaim",lastLow.price);
  const priorTrend=trend;
  if(bos){brokenLevel=lastHigh.price;bosAt=i;trend="bullish";}
  if(bos&&priorTrend==="bearish"&&displacement)emit("choch_displacement",lastLow.price);
  // Retest of a confirmed bullish BOS level within 0.25 ATR, within 12 bars.
  if(brokenLevel!==null&&i>bosAt&&i-bosAt<=12&&x.low<=brokenLevel+0.25*a&&x.close>brokenLevel&&bullish)emit("bullish_bos_retest",Math.min(lastLow.price,x.low));
  if(swept&&bos&&fvg&&displacement)emit("sweep_bos_fvg_confluence",lastLow.price);
  if(i-bosAt>12)brokenLevel=null;
  if(x.close<lastLow.price)trend="bearish";
 }
 return signals;
}
function outcome(s){const sl=s.entry-s.stopDistance,tp=s.entry+2*s.stopDistance;for(let i=s.index;i<Math.min(s.candles.length,s.index+HORIZON);i++){const x=s.candles[i],a=x.low<=sl,b=x.high>=tp;if(a&&b)return "AMBIGUOUS";if(a)return "LOSS";if(b)return "WIN";}return "TIMEOUT";}
function stats(rows){const out=rows.map(outcome),resolved=out.filter(x=>x==="WIN"||x==="LOSS"),wins=resolved.filter(x=>x==="WIN").length,losses=resolved.length-wins;return {signals:rows.length,resolved:resolved.length,wins,losses,winRatePct:resolved.length?+(100*wins/resolved.length).toFixed(2):null,expectancyR:resolved.length?+((wins*2-losses)/resolved.length).toFixed(3):null,ambiguous:out.filter(x=>x==="AMBIGUOUS").length,timeouts:out.filter(x=>x==="TIMEOUT").length};}
async function main(){const raw=Number(process.env.BACKTEST_DAYS||730),days=Number.isFinite(raw)?Math.max(365,Math.min(1460,raw)):730,end=Math.floor(Date.now()/1000/TF)*TF,start=end-days*86400,client=await connect(),clock={last:0};const report={generatedAt:new Date().toISOString(),mode:"historical_only_market_structure_buy_regime_filter_study",requestedDays:days,timeframe:"H1",method:"confirmed 3-left/3-right pivots; pivot only available after three right-hand candles close",entry:"next H1 open after completed signal candle",target:"2R",holdingLimitH1:HORIZON,cooldownH1:12,regimeFilters:"Wilder-smoothed ADX14 >=20 or >=25; EMA50 rising over 10 H1 candles; Wilder ATR14 at/above rolling median of up to 50 ATR observations; combined filters tested independently",splits:"50% train / 25% validation / 25% final holdout by candle time",sameCandleConflict:"ambiguous, excluded",forwardTesting:false,telegram:false,execution:false,productionMutation:false,markets:{}};
 try{const activeReply=await client.ask({active_symbols:"full"});if(activeReply.error)throw new Error(activeReply.error.message);for(const key of ["JD75","JD100"]){const found=(activeReply.active_symbols||[]).find(s=>String(s.underlying_symbol_name||s.display_name||"").toLowerCase().replace(/[^a-z0-9]/g,"")===(key==="JD75"?"jump75index":"jump100index"));if(!found){report.markets[key]={status:"symbol_not_found"};continue;}const symbol=found.underlying_symbol||found.symbol,c=await history(client,symbol,start,end,clock),regimeIndicatorsCache=regimeIndicators(c),families=structure(c),first=c[0]?.epoch??null,last=c.at(-1)?.epoch??null,span=first!==null&&last!==null?last-first:0,b1=first+span*.5,b2=first+span*.75,strategies={};for(const [name,ss] of Object.entries(families)){const parts={train:ss.filter(s=>s.epoch<b1),validation:ss.filter(s=>s.epoch>=b1&&s.epoch<b2),holdout:ss.filter(s=>s.epoch>=b2)};strategies[name]={};for(const [split,rows] of Object.entries(parts)){strategies[name][split]={};for(const [filter,keep] of Object.entries({baseline:()=>true,adx20:i=>regimeIndicatorsCache.strongTrend[i],adx25:i=>regimeIndicatorsCache.strongTrend25[i],ema50_rising:i=>regimeIndicatorsCache.trendUp[i],volatility_expansion:i=>regimeIndicatorsCache.volExpansion[i],adx20_and_ema50_rising:i=>regimeIndicatorsCache.strongTrend[i]&&regimeIndicatorsCache.trendUp[i],adx20_and_volatility_expansion:i=>regimeIndicatorsCache.strongTrend[i]&&regimeIndicatorsCache.volExpansion[i]})){const selected=filter==="baseline"?rows:rows.filter(s=>keep(s.index-1));strategies[name][split][filter]=stats(selected);}}}const requestedStartEpoch=Math.ceil(start/TF)*TF,availableStartEpoch=c.historyDiagnostics?.oldestReturnedEpoch??first,effectiveStartEpoch=Math.max(requestedStartEpoch,availableStartEpoch??requestedStartEpoch),expectedStartEpoch=effectiveStartEpoch,expectedLastEpoch=Math.floor((end-TF)/TF)*TF,expectedCandles=Math.max(0,Math.floor((expectedLastEpoch-expectedStartEpoch)/TF)+1),requestedExpectedCandles=Math.max(0,Math.floor((expectedLastEpoch-requestedStartEpoch)/TF)+1),preAvailableSlots=Math.max(0,Math.floor((effectiveStartEpoch-requestedStartEpoch)/TF)),returnedEpochs=new Set(c.map(row=>row.epoch)),missingExpectedSlots=[];for(let epoch=expectedStartEpoch;epoch<=expectedLastEpoch;epoch+=TF){if(!returnedEpochs.has(epoch))missingExpectedSlots.push(epoch);}const missingExpectedCount=missingExpectedSlots.length,coveragePct=expectedCandles?+(100*(expectedCandles-missingExpectedCount)/expectedCandles).toFixed(2):null,requestedWindowMissingSlots=preAvailableSlots+missingExpectedCount,requestedWindowCoveragePct=requestedExpectedCandles?+(100*(requestedExpectedCandles-requestedWindowMissingSlots)/requestedExpectedCandles).toFixed(2):null,continuityComplete=Boolean(c.historyDiagnostics?.continuityComplete),firstBoundaryComplete=first===expectedStartEpoch,lastBoundaryComplete=last===expectedLastEpoch,coverageComplete=expectedCandles>0&&missingExpectedCount===0&&continuityComplete&&firstBoundaryComplete&&lastBoundaryComplete,requestedWindowComplete=requestedWindowMissingSlots===0&&continuityComplete&&first===requestedStartEpoch&&lastBoundaryComplete,status=!c.length?"data_unavailable":!coverageComplete?"incomplete_history":requestedWindowComplete?"complete":requestedWindowCoveragePct>=99?"complete_available_history":"insufficient_requested_history";report.markets[key]={status,displayName:found.underlying_symbol_name||found.display_name,symbol,candles:c.length,coverage:{firstEpoch:first,lastEpoch:last,actualDays:+(span/86400).toFixed(1),requestedDays:days,requestedStartEpoch,effectiveStartEpoch,expectedStartEpoch,expectedLastEpoch,expectedCandles,requestedExpectedCandles,returnedCandles:c.length,preAvailableSlots,requestedWindowMissingSlots,requestedWindowCoveragePct,requestedWindowComplete,missingExpectedCount,missingExpectedFirstEpoch:missingExpectedSlots[0]??null,missingExpectedLastEpoch:missingExpectedSlots.at(-1)??null,firstBoundaryComplete,lastBoundaryComplete,coveragePct,coverageComplete,continuityComplete,missingH1Slots:c.historyDiagnostics?.missingH1Slots??null,shortIntervals:c.historyDiagnostics?.shortIntervals??null,excessCandles:c.historyDiagnostics?.excessCandles??null,shortfallDays:+Math.max(0,days-span/86400).toFixed(1)},historyDiagnostics:c.historyDiagnostics||null,strategies};}}finally{client.close();}const out=process.env.OUTPUT||path.join(getDataDir(),"jd75_jd100_market_structure_report.json");fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({event:"market_structure_study_complete",output:out,markets:report.markets}));}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

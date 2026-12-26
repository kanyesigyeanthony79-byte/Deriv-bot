"use strict";

// JD50 SELL diagnostic: regime, entry location, MAE/MFE and exit-target study.
// Historical candles only. This is descriptive research, not a production filter.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const baseline=require("./five_market_historical_backtest");
const TF={D1:86400,H4:14400,H1:3600},PAGE=1000,GAP=12000,RETRIES=5;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function clean(rows){
 const m=new Map();
 for(const x of rows||[]){
  const c={epoch:+x.epoch,open:+x.open,high:+x.high,low:+x.low,close:+x.close};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);
 }
 return [...m.values()].sort((a,b)=>a.epoch-b.epoch);
}
async function history(client,symbol,granularity,start,end,clock){
 const all=[];let cursor=end;
 while(cursor>start){
  const wait=GAP-(Date.now()-clock.last);if(wait>0)await sleep(wait);
  let reply,error;
  for(let n=0;n<=RETRIES;n++){
   try{
    clock.last=Date.now();
    reply=await client.ask({ticks_history:symbol,end:cursor,count:PAGE,adjust_start_time:1,granularity,style:"candles"});
    if(!reply.error)break;
    error=new Error(reply.error.message||"history error");
   }catch(e){error=e;}
   if(!/rate limit|ticks_history_expensive|too many requests/i.test(String(error?.message)))throw error;
   if(n===RETRIES)throw error;
   await sleep(15000*(n+1));
  }
  const batch=clean(reply.candles).filter(c=>c.epoch>=start&&c.epoch<=cursor);
  if(!batch.length)break;
  all.push(...batch);const first=batch[0].epoch;if(first<=start)break;cursor=first-granularity;
 }
 return clean(all).filter(c=>c.epoch+granularity<=end);
}
function percentile(sorted,value){
 if(!sorted.length)return null;
 let n=0;while(n<sorted.length&&sorted[n]<=value)n++;
 return +(100*n/sorted.length).toFixed(1);
}
function adxAt(rows,index,period=14){
 if(index<period*2+1)return null;
 const tr=[],plus=[],minus=[];
 for(let i=1;i<=index;i++){
  const p=rows[i-1],c=rows[i];
  tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));
  const up=c.high-p.high,down=p.low-c.low;
  plus.push(up>down&&up>0?up:0);minus.push(down>up&&down>0?down:0);
 }
 const smooth=a=>{let x=a.slice(0,period).reduce((u,v)=>u+v,0);const out=[x];for(let i=period;i<a.length;i++){x=x-x/period+a[i];out.push(x);}return out;};
 const st= smooth(tr),sp=smooth(plus),sm=smooth(minus),dx=[];
 for(let i=0;i<st.length;i++){
  const p=st[i]?100*sp[i]/st[i]:0,m=st[i]?100*sm[i]/st[i]:0;
  dx.push(p+m?100*Math.abs(p-m)/(p+m):0);
 }
 if(dx.length<period)return null;
 let a=dx.slice(0,period).reduce((u,v)=>u+v,0)/period;
 for(let i=period;i<dx.length;i++)a=(a*(period-1)+dx[i])/period;
 return a;
}
function tradePath(s,stopAtr,targetR){
 const risk=s.atr*stopAtr,sl=s.entry+risk,tp=s.entry-risk*targetR;
 let mfe=0,mae=0;
 for(let i=s.index;i<Math.min(s.h1.length,s.index+96);i++){
  const c=s.h1[i];mfe=Math.max(mfe,(s.entry-c.low)/risk);mae=Math.max(mae,(c.high-s.entry)/risk);
  const hitSL=c.high>=sl,hitTP=c.low<=tp;
  if(hitSL&&hitTP)return {outcome:"AMBIGUOUS",mfeR:+mfe.toFixed(3),maeR:+mae.toFixed(3),bars:i-s.index+1};
  if(hitSL)return {outcome:"SL",mfeR:+mfe.toFixed(3),maeR:+mae.toFixed(3),bars:i-s.index+1};
  if(hitTP)return {outcome:"TP",mfeR:+mfe.toFixed(3),maeR:+mae.toFixed(3),bars:i-s.index+1};
 }
 return {outcome:"TIMEOUT",mfeR:+mfe.toFixed(3),maeR:+mae.toFixed(3),bars:Math.min(96,s.h1.length-s.index)};
}
function featureFor(s,h4){
 const si=s.index-1,sc=s.h1[si],h4i=baseline.latestClosed(h4,TF.H4,sc.epoch+TF.H1);
 const h4rows=h4.slice(0,h4i+1),h1rows=s.h1.slice(0,si+1);
 const e20=baseline.ema(h1rows.map(x=>x.close),20),e50=baseline.ema(h1rows.map(x=>x.close),50);
 const h4e20=baseline.ema(h4rows.map(x=>x.close),20),h4e50=baseline.ema(h4rows.map(x=>x.close),50);
 const h4prior=baseline.ema(h4rows.slice(0,-3).map(x=>x.close),20);
 const a=baseline.atr(h1rows),adx=adxAt(s.h1,si);
 const atrHistory=[];
 for(let i=Math.max(20,si-100);i<=si;i++) {const v=baseline.atr(s.h1.slice(0,i+1));if(v)atrHistory.push(v);}
 const atrPct=percentile(atrHistory.slice().sort((x,y)=>x-y),a);
 const prior=h1rows.slice(-21,-1),support=prior.length?Math.min(...prior.map(x=>x.low)):null;
 const supportAtr=support===null?null:(s.entry-support)/(a||1);
 const range=sc.high-sc.low,body=Math.abs(sc.close-sc.open);
 const closeLocation=range?(sc.close-sc.low)/range:null;
 const distE20=a?(sc.close-e20)/a:null,distE50=a?(sc.close-e50)/a:null;
 return {
  h4Bias:h4e20<h4e50&&h4e20<h4prior?"BEARISH":h4e20>h4e50&&h4e20>h4prior?"BULLISH":"MIXED",
  adx,adxBand:adx===null?"UNKNOWN":adx>=25?"TRENDING":"WEAK_TREND",
  atrPercentile:atrPct,volatilityBand:atrPct===null?"UNKNOWN":atrPct<33?"LOW":atrPct>67?"HIGH":"MID",
  supportDistanceAtr:supportAtr,supportBand:supportAtr===null?"UNKNOWN":supportAtr<0.5?"NEAR_SUPPORT":supportAtr<1.5?"MID_SUPPORT":"CLEAR_OF_SUPPORT",
  h1Ema20DistanceAtr:distE20,h1Ema50DistanceAtr:distE50,
  signalBodyAtr:a?body/a:null,signalCloseLocation:closeLocation
 };
}
function summarize(rows,targetR){
 const resolved=rows.filter(x=>["TP","SL"].includes(x.path.outcome));
 const wins=resolved.filter(x=>x.path.outcome==="TP").length,losses=resolved.length-wins;
 return {signals:rows.length,resolved:resolved.length,wins,losses,
  winRatePct:resolved.length?+(100*wins/resolved.length).toFixed(2):null,
  expectancyR:resolved.length?+((wins*targetR-losses)/resolved.length).toFixed(4):null,
  avgMfeR:rows.length?+(rows.reduce((a,x)=>a+x.path.mfeR,0)/rows.length).toFixed(3):null,
  avgMaeR:rows.length?+(rows.reduce((a,x)=>a+x.path.maeR,0)/rows.length).toFixed(3):null,
  avgBarsToResolution:resolved.length?+(resolved.reduce((a,x)=>a+x.path.bars,0)/resolved.length).toFixed(1):null};
}
function groupBy(rows,key,targetR){
 const map={};
 for(const row of rows){const k=row.features[key]??"UNKNOWN";(map[k]??=[]).push(row);}
 return Object.fromEntries(Object.entries(map).map(([k,v])=>[k,summarize(v,targetR)]));
}
function targetGrid(rows){
 const grid=[];
 for(const targetR of [1,1.5,2,2.5,3]){
  const sample=rows.map(s=>({...s,path:tradePath(s,1.5,targetR)}));
  grid.push({stopAtr:1.5,targetR,training:summarize(sample.filter(x=>x.epoch<rows.splitEpoch),targetR),
   holdout:summarize(sample.filter(x=>x.epoch>=rows.splitEpoch),targetR)});
 }
 return grid;
}
function analyze(signals,h4){
 const split=signals.length?signals[Math.floor(signals.length*.6)].epoch:0;
 const rows=signals.map(s=>({epoch:s.epoch,entry:s.entry,atr:s.atr,
  features:featureFor(s,h4),path:tradePath(s,1.5,2)}));
 const training=rows.filter(x=>x.epoch<split),holdout=rows.filter(x=>x.epoch>=split);
 const allWithSignals=signals.map(s=>s);
 return {splitEpoch:split,training:summarize(training,2),holdout:summarize(holdout,2),
  regimes:{training:{h4Bias:groupBy(training,"h4Bias",2),adx:groupBy(training,"adxBand",2),
    volatility:groupBy(training,"volatilityBand",2),support:groupBy(training,"supportBand",2)},
   holdout:{h4Bias:groupBy(holdout,"h4Bias",2),adx:groupBy(holdout,"adxBand",2),
    volatility:groupBy(holdout,"volatilityBand",2),support:groupBy(holdout,"supportBand",2)}},
  targetGrid:[1,1.5,2,2.5,3].map(targetR=>{
   const tr=signals.filter(s=>s.epoch<split).map(s=>({...s,path:tradePath(s,1.5,targetR)}));
   const ho=signals.filter(s=>s.epoch>=split).map(s=>({...s,path:tradePath(s,1.5,targetR)}));
   return {stopAtr:1.5,targetR,training:summarize(tr,targetR),holdout:summarize(ho,targetR)};
  }),
  tradeLog:rows.map(x=>({epoch:x.epoch,entry:x.entry,atr:x.atr,features:x.features,path:x.path})),
  notes:["Descriptive buckets are not statistically validated filters.",
   "Target grid uses the same fixed 1.5 ATR stop and next-H1-open entry.",
   "Same-candle stop/target touches are ambiguous and excluded from win-rate and expectancy.",
   "Holdout is reported once; do not select filters based on its result."]};
}
async function main(){
 const days=Math.max(365,Number(process.env.BACKTEST_DAYS||365)),end=Math.floor(Date.now()/1000),start=end-days*86400;
 const client=await connect(),clock={last:0};
 const report={generatedAt:new Date().toISOString(),mode:"historical_only_jd50_sell_regime_entry_exit_diagnostic",
  market:"JD50",window:{startEpoch:start,endEpoch:end,requestedDays:days},
  safeguards:{historicalOnly:true,completedCandlesOnly:true,noLookahead:true,forwardTesting:false,
   telegram:false,execution:false,productionMutation:false}};
 try{
  const active=await client.ask({active_symbols:"full"});if(active.error)throw new Error(active.error.message);
  const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const found=(active.active_symbols||[]).find(x=>norm(x.underlying_symbol_name||x.display_name)==="jump50index");
  if(!found)throw new Error("JD50 symbol not found");
  const symbol=found.underlying_symbol||found.symbol;
  const d1=await history(client,symbol,TF.D1,start,end,clock),h4=await history(client,symbol,TF.H4,start,end,clock),
   h1=await history(client,symbol,TF.H1,start,end,clock);
  const signals=baseline.buildSignals(d1,h4,h1).filter(s=>s.direction==="SELL");
  report.symbol=symbol;report.coverage={D1:d1.length,H4:h4.length,H1:h1.length};
  report.signalCount=signals.length;report.analysis=analyze(signals,h4);
 }finally{client.close();}
 const output=process.env.OUTPUT||path.join(getDataDir(),"jd50_sell_regime_entry_exit_report.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"jd50_sell_regime_diagnostic_complete",output,signalCount:report.signalCount,
  training:report.analysis.training,holdout:report.analysis.holdout,targetGrid:report.analysis.targetGrid}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={clean,percentile,adxAt,tradePath,featureFor,summarize,groupBy,analyze};

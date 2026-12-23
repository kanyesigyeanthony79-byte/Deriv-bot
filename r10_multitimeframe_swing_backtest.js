"use strict";

// Volatility 10 D1/H4/H1 swing continuation research.
// Closed-candle alignment only; historical replay only; no production side effects.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const SYMBOL="R_10", TF={D1:86400,H4:14400,H1:3600};
const PAGE=1000,GAP=5000,RETRIES=5,WARMUP=60,HORIZON=96,COOLDOWN=4;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){
 const m=new Map();
 for(const x of rows||[]){
  const c={epoch:Number(x.epoch),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);
 }
 return [...m.values()].sort((a,b)=>a.epoch-b.epoch);
}
async function history(client,symbol,granularity,start,end){
 const all=[];let cursor=end,last=0;
 while(cursor>start){
  const wait=GAP-(Date.now()-last);if(wait>0)await sleep(wait);
  let reply,err;
  for(let n=0;n<=RETRIES;n++){
   try{last=Date.now();reply=await client.ask({ticks_history:symbol,end:cursor,count:PAGE,adjust_start_time:1,granularity,style:"candles"});if(!reply.error)break;err=new Error(reply.error.message||"history error");}
   catch(e){err=e;}
   if(!/rate limit|ticks_history_expensive/i.test(err.message))throw err;
   if(n===RETRIES)throw err;
   await sleep(15000*(n+1));
  }
  const batch=clean(reply.candles).filter(c=>c.epoch>=start&&c.epoch<=cursor);
  if(!batch.length)break;
  all.push(...batch);const first=batch[0].epoch;if(first<=start)break;cursor=first-granularity;
 }
 return clean(all).filter(c=>c.epoch+granularity<=end);
}
function ema(vals,p){if(vals.length<p)return null;const k=2/(p+1);let v=vals.slice(0,p).reduce((a,b)=>a+b,0)/p;for(let i=p;i<vals.length;i++)v=vals[i]*k+v*(1-k);return v;}
function atr(cs,p=14){
 if(cs.length<=p)return null;const tr=[];
 for(let i=1;i<cs.length;i++)tr.push(Math.max(cs[i].high-cs[i].low,Math.abs(cs[i].high-cs[i-1].close),Math.abs(cs[i].low-cs[i-1].close)));
 let a=tr.slice(0,p).reduce((x,y)=>x+y,0)/p;for(let i=p;i<tr.length;i++)a=(a*(p-1)+tr[i])/p;return a;
}
function latestClosed(rows,tf,cutoff){
 let lo=0,hi=rows.length-1,best=-1;
 while(lo<=hi){const mid=(lo+hi)>>1;if(rows[mid].epoch+tf<=cutoff){best=mid;lo=mid+1;}else hi=mid-1;}
 return best;
}
function trend(rows,i){
 const cs=rows.slice(0,i+1),cl=cs.map(x=>x.close);
 if(cl.length<55)return null;
 const fast=ema(cl,20),slow=ema(cl,50),prior=ema(cl.slice(0,-5),50);
 if(fast>slow&&slow>prior)return "BUY";
 if(fast<slow&&slow<prior)return "SELL";
 return null;
}
function h4Setup(rows,i,dir){
 if(i<55)return false;
 const cs=rows.slice(0,i+1),cl=cs.map(x=>x.close),e20=ema(cl,20),e50=ema(cl,50),c=cs.at(-1),p=cs.at(-2),a=atr(cs);
 if(!a)return false;
 const touched=dir==="BUY"?c.low<=e20||c.low<=e50:c.high>=e20||c.high>=e50;
 const reclaim=dir==="BUY"?c.close>e20&&c.close>p.high&&c.close>c.open:c.close<e20&&c.close<p.low&&c.close<c.open;
 return touched&&reclaim;
}
function resolve(signal,stopAtr,targetR){
 const risk=signal.atr*stopAtr,buy=signal.direction==="BUY";
 const sl=buy?signal.entry-risk:signal.entry+risk,tp=buy?signal.entry+risk*targetR:signal.entry-risk*targetR;
 for(let i=signal.entryIndex;i<Math.min(signal.h1.length,signal.entryIndex+HORIZON);i++){
  const c=signal.h1[i],s=buy?c.low<=sl:c.high>=sl,t=buy?c.high>=tp:c.low<=tp;
  if(s&&t)return "AMBIGUOUS";if(s)return "SL";if(t)return "TP";
 }
 return "TIMEOUT";
}
function summary(signals,stopAtr,targetR){
 const outcomes=signals.map(s=>resolve(s,stopAtr,targetR)),done=outcomes.filter(x=>x==="TP"||x==="SL"),wins=done.filter(x=>x==="TP").length;
 const r=wins*targetR-(done.length-wins);
 return {signals:signals.length,resolved:done.length,wins,losses:done.length-wins,
  ambiguous:outcomes.filter(x=>x==="AMBIGUOUS").length,timeouts:outcomes.filter(x=>x==="TIMEOUT").length,
  winRatePct:done.length?Number((100*wins/done.length).toFixed(2)):null,
  expectancyR:done.length?Number((r/done.length).toFixed(4)):null,totalR:Number(r.toFixed(3))};
}
function buildSignals(d1,h4,h1){
 const signals=[];let last=-Infinity;
 for(let i=WARMUP;i<h1.length-1;i++){
  const c=h1[i],closeTime=c.epoch+TF.H1;
  if(closeTime-last<COOLDOWN*TF.H1)continue;
  const di=latestClosed(d1,TF.D1,closeTime),qi=latestClosed(h4,TF.H4,closeTime);
  if(di<55||qi<55)continue;
  const dir=trend(d1,di);if(!dir||!h4Setup(h4,qi,dir))continue;
  const prev=h1[i-1],confirm=dir==="BUY"?c.close>prev.high&&c.close>c.open:c.close<prev.low&&c.close<c.open;
  if(!confirm)continue;
  const a=atr(h1.slice(0,i+1));if(!a)continue;
  signals.push({epoch:c.epoch,direction:dir,entryEpoch:h1[i+1].epoch,entry:h1[i+1].open,atr:a,entryIndex:i+1,h1});
  last=c.epoch;
 }
 return signals;
}
async function main(){
 const days=Math.max(120,Number(process.env.BACKTEST_DAYS||365)),end=Math.floor(Date.now()/1000),start=end-days*86400;
 const client=await connect();let d1,h4,h1;
 try{
  const active=await client.ask({active_symbols:"brief"});if(active.error)throw new Error(active.error.message);
  const available=(active.active_symbols||[]).some(x=>(x.underlying_symbol||x.symbol)===SYMBOL);
  if(!available)throw new Error("R_10 is not available in active_symbols");
  d1=await history(client,SYMBOL,TF.D1,start,end);
  h4=await history(client,SYMBOL,TF.H4,start,end);
  h1=await history(client,SYMBOL,TF.H1,start,end);
 }finally{client.close();}
 const signals=buildSignals(d1,h4,h1),split=signals.length?signals[Math.floor(signals.length*.6)].epoch:0;
 const out={generatedAt:new Date().toISOString(),mode:"historical_only_r10_swing_research",
  market:SYMBOL,window:{startEpoch:start,endEpoch:end,days},timeframes:{D1:d1.length,H4:h4.length,H1:h1.length},
  method:{D1:"EMA20/EMA50 alignment with EMA50 slope over five completed D1 candles",
   H4:"pullback touches EMA20 or EMA50 then reclaims EMA20 and breaks prior H4 high/low",
   H1:"directional candle closes beyond prior H1 high/low; entry at next H1 open",
   stopAtr:[1,1.5,2],targetsR:[2,2.5,3],holdingH1Candles:HORIZON,
   split:"chronological 60% discovery / 40% untouched holdout",
   lookahead:"D1/H4 candles included only after their close; H1 signal candle completed before next-open entry",
   ambiguous:"excluded from win rate and expectancy",timeout:"excluded from win rate and expectancy",
   telegram:false,execution:false,productionMutation:false},
  signalCount:signals.length,splitEpoch:split,results:[]};
 for(const dir of ["BUY","SELL"]){
  const all=signals.filter(s=>s.direction===dir),train=all.filter(s=>s.epoch<split),test=all.filter(s=>s.epoch>=split);
  for(const stop of [1,1.5,2])for(const target of [2,2.5,3])
   out.results.push({direction:dir,stopAtr:stop,targetR:target,training:summary(train,stop,target),holdout:summary(test,stop,target)});
 }
 const output=process.env.OUTPUT||path.join(getDataDir(),"r10_multitimeframe_swing_report.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(out,null,2)+"\n");
 console.log(JSON.stringify({event:"r10_swing_research_completed",output,signals:signals.length,timeframes:out.timeframes}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={ema,atr,latestClosed,trend,h4Setup,resolve,summary,buildSignals};

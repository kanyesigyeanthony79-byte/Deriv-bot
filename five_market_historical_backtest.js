"use strict";

// Six-market historical-only D1/H4/H1 swing replay. Historical candles only; never forward test.
// Symbol IDs are resolved from Deriv active_symbols by exact display name.
// No subscriptions, forward testing, Telegram, orders, or production writes.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const TARGETS=[
 ["R_10","Volatility 10 Index"],
 ["R_25","Volatility 25 Index"],
 ["R_50","Volatility 50 Index"],
 ["R_75","Volatility 75 Index"],
 ["JD100","Jump 100 Index"],
 ["JD50","Jump 50 Index"]
];
const TF={D1:86400,H4:14400,H1:3600},PAGE=1000,GAP=12000,RETRIES=5;
const WARMUP=55,HORIZON=96,COOLDOWN=4;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){
 const m=new Map();
 for(const x of rows||[]){
  const c={epoch:Number(x.epoch),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);
 }
 return [...m.values()].sort((a,b)=>a.epoch-b.epoch);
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
  const first=batch[0].epoch;
  if(first<=start)break;
  cursor=first-granularity;
 }
 return clean(all).filter(c=>c.epoch+granularity<=end);
}
function ema(v,p){
 if(v.length<p)return null;
 const k=2/(p+1);let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p;
 for(let i=p;i<v.length;i++)x=v[i]*k+x*(1-k);
 return x;
}
function atr(cs,p=14){
 if(cs.length<=p)return null;
 const tr=[];
 for(let i=1;i<cs.length;i++)tr.push(Math.max(cs[i].high-cs[i].low,Math.abs(cs[i].high-cs[i-1].close),Math.abs(cs[i].low-cs[i-1].close)));
 let a=tr.slice(0,p).reduce((x,y)=>x+y,0)/p;
 for(let i=p;i<tr.length;i++)a=(a*(p-1)+tr[i])/p;
 return a;
}
function latestClosed(rows,tf,cutoff){
 let lo=0,hi=rows.length-1,best=-1;
 while(lo<=hi){const m=(lo+hi)>>1;if(rows[m].epoch+tf<=cutoff){best=m;lo=m+1;}else hi=m-1;}
 return best;
}
function trend(rows,i){
 if(i<50)return null;
 const cs=rows.slice(0,i+1),v=cs.map(x=>x.close),fast=ema(v,20),slow=ema(v,50),prior=ema(v.slice(0,-5),50);
 if(fast>slow&&slow>prior)return "BUY";
 if(fast<slow&&slow<prior)return "SELL";
 return null;
}
function h4Setup(rows,i,dir){
 if(i<50)return false;
 const cs=rows.slice(0,i+1),v=cs.map(x=>x.close),e20=ema(v,20),e50=ema(v,50),c=cs.at(-1),p=cs.at(-2);
 const touched=dir==="BUY"?c.low<=e20||c.low<=e50:c.high>=e20||c.high>=e50;
 const reclaim=dir==="BUY"?c.close>e20&&c.close>p.high&&c.close>c.open:c.close<e20&&c.close<p.low&&c.close<c.open;
 return touched&&reclaim;
}
function buildSignals(d1,h4,h1){
 const out=[];let last=-Infinity;
 for(let i=WARMUP;i<h1.length-1;i++){
  const c=h1[i],closeTime=c.epoch+TF.H1;
  if(closeTime-last<COOLDOWN*TF.H1)continue;
  const di=latestClosed(d1,TF.D1,closeTime),qi=latestClosed(h4,TF.H4,closeTime);
  if(di<50||qi<50)continue;
  const dir=trend(d1,di);
  if(!dir||!h4Setup(h4,qi,dir))continue;
  const p=h1[i-1],confirmed=dir==="BUY"?c.close>p.high&&c.close>c.open:c.close<p.low&&c.close<c.open;
  if(!confirmed)continue;
  const a=atr(h1.slice(0,i+1));if(!a)continue;
  out.push({epoch:c.epoch,direction:dir,entry:h1[i+1].open,atr:a,index:i+1,h1});
  last=c.epoch;
 }
 return out;
}
function resolve(s,stop,target){
 const buy=s.direction==="BUY",risk=s.atr*stop,sl=buy?s.entry-risk:s.entry+risk,tp=buy?s.entry+risk*target:s.entry-risk*target;
 for(let i=s.index;i<Math.min(s.h1.length,s.index+HORIZON);i++){
  const c=s.h1[i],a=buy?c.low<=sl:c.high>=sl,b=buy?c.high>=tp:c.low<=tp;
  if(a&&b)return "AMBIGUOUS";if(a)return "SL";if(b)return "TP";
 }
 return "TIMEOUT";
}
function stats(rows,stop,target){
 const outcomes=rows.map(s=>resolve(s,stop,target));
 const resolved=outcomes.map((outcome,i)=>({outcome,epoch:rows[i].epoch}))
  .filter(x=>x.outcome==="TP"||x.outcome==="SL").sort((a,b)=>a.epoch-b.epoch);
 const wins=resolved.filter(x=>x.outcome==="TP").length,losses=resolved.length-wins;
 const returns=resolved.map(x=>x.outcome==="TP"?target:-1);
 let equity=0,peak=0,maxDrawdown=0,lossStreak=0,longestLosingStreak=0;
 for(const r of returns){
  equity+=r;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);
  if(r<0){lossStreak++;longestLosingStreak=Math.max(longestLosingStreak,lossStreak);}else lossStreak=0;
 }
 const net=wins*target-losses;
 return {signals:rows.length,resolved:resolved.length,wins,losses,winRatePct:resolved.length?+(100*wins/resolved.length).toFixed(2):null,
  expectancyR:resolved.length?+(net/resolved.length).toFixed(4):null,totalR:+net.toFixed(3),
  maxDrawdownR:+maxDrawdown.toFixed(3),longestLosingStreak,
  ambiguous:outcomes.filter(x=>x==="AMBIGUOUS").length,timeouts:outcomes.filter(x=>x==="TIMEOUT").length};
}
function coverage(rows,start,end,tf){
 const expected=Math.max(0,Math.floor((end-start)/tf));
 return {candles:rows.length,expectedApprox:expected,coveragePct:expected?+(100*rows.length/expected).toFixed(2):null,
  firstEpoch:rows[0]?.epoch??null,lastEpoch:rows.at(-1)?.epoch??null};
}
async function main(){
 const days=Math.max(365,Number(process.env.BACKTEST_DAYS||365)),end=Math.floor(Date.now()/1000),start=end-days*86400;
 const client=await connect(),clock={last:0};
 const report={generatedAt:new Date().toISOString(),mode:"historical_only_six_market_d1_h4_h1_swing",
  window:{startEpoch:start,endEpoch:end,days},rules:{D1:"EMA20/EMA50 trend and EMA50 five-candle slope",H4:"EMA20/50 pullback touch, EMA20 reclaim and prior-candle breakout",H1:"completed directional confirmation; entry next H1 open",holdingH1Candles:HORIZON,
  stopsATR:[1,1.5,2],targetsR:[2,2.5,3],split:"first 60% of signals for research; final 40% chronological holdout",
  regimeSlices:"three equal chronological calendar-time periods; each slice reports all fixed stop/target combinations",
  intrabarConflict:"if stop and target both touched in one candle, classify ambiguous and exclude",forwardTesting:false,telegram:false,execution:false,productionMutation:false},markets:{}};
 try{
  const active=await client.ask({active_symbols:"full"});
  if(active.error)throw new Error(active.error.message);
  const symbols=active.active_symbols||[];
  const normalizeName=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const symbolAudit=symbols.map(x=>({symbol:x.underlying_symbol||x.symbol||null,name:x.underlying_symbol_name||x.display_name||null}));
  report.symbolDiscovery={responseCount:symbols.length,fieldExamples:symbols.slice(0,3).map(x=>Object.keys(x)),volSwitchCandidates:symbolAudit.filter(x=>/switch|vol\s*switch/i.test(x.name||"")),availableSymbolNames:symbolAudit.map(x=>x.name).filter(Boolean).sort()};
  for(const [key,name] of TARGETS){
   const wanted=normalizeName(name);
   const sym=symbols.find(x=>normalizeName(x.underlying_symbol_name||x.display_name)===wanted);
   if(!sym){report.markets[key]={status:"symbol_not_found",requestedName:name,diagnosticCandidates:symbolAudit.filter(x=>key==="VOLSWITCH_HIGH"?/volswitch|switch.*vol/i.test(x.name||""):/jump|volatility/i.test(x.name||"")).slice(0,20)};continue;}
   const symbol=sym.underlying_symbol||sym.symbol;
   const d1=await history(client,symbol,TF.D1,start,end,clock);
   const h4=await history(client,symbol,TF.H4,start,end,clock);
   const h1=await history(client,symbol,TF.H1,start,end,clock);
   const signals=buildSignals(d1,h4,h1);
   const byDirection={};
   for(const dir of ["BUY","SELL"]){
    const all=signals.filter(s=>s.direction===dir);
    // Split each direction independently so one-sided early/late distributions
    // cannot leave a direction with zero holdout observations.
    const split=all.length?all[Math.floor(all.length*.6)].epoch:0;
    const train=all.filter(s=>s.epoch<split),hold=all.filter(s=>s.epoch>=split);
    const actualStart=Math.max(d1[0]?.epoch??start,h4[0]?.epoch??start,h1[0]?.epoch??start);
    const actualEnd=Math.min((d1.at(-1)?.epoch??end)+TF.D1,(h4.at(-1)?.epoch??end)+TF.H4,(h1.at(-1)?.epoch??end)+TF.H1);
    const periodBounds=[actualStart,actualStart+(actualEnd-actualStart)/3,actualStart+2*(actualEnd-actualStart)/3,actualEnd];
    const periods=[0,1,2].map(n=>({
     label:`period_${n+1}`,
     startEpoch:Math.floor(periodBounds[n]),
     endEpoch:Math.floor(periodBounds[n+1]),
     signals:all.filter(s=>s.epoch>=periodBounds[n]&&s.epoch<periodBounds[n+1])
    }));
    byDirection[dir]={splitEpoch:split,trainingSignals:train.length,holdoutSignals:hold.length,periods:periods.map(p=>({label:p.label,startEpoch:p.startEpoch,endEpoch:p.endEpoch,signalCount:p.signals.length,grid:[]})),grid:[]};
    for(const stop of [1,1.5,2])for(const target of [2,2.5,3]){
     const row={stopAtr:stop,targetR:target,training:stats(train,stop,target),holdout:stats(hold,stop,target)};
     row.periods=periods.map(p=>({label:p.label,...stats(p.signals,stop,target)}));
     byDirection[dir].grid.push(row);
    }
   }
   report.markets[key]={status:"complete",displayName:name,symbol,
    actualWindow:{startEpoch:Math.max(d1[0]?.epoch??start,h4[0]?.epoch??start,h1[0]?.epoch??start),endEpoch:Math.min((d1.at(-1)?.epoch??end)+TF.D1,(h4.at(-1)?.epoch??end)+TF.H4,(h1.at(-1)?.epoch??end)+TF.H1),days:+((Math.min((d1.at(-1)?.epoch??end)+TF.D1,(h4.at(-1)?.epoch??end)+TF.H4,(h1.at(-1)?.epoch??end)+TF.H1)-Math.max(d1[0]?.epoch??start,h4[0]?.epoch??start,h1[0]?.epoch??start))/86400).toFixed(2)},
    candleCoverage:{D1:coverage(d1,start,end,TF.D1),H4:coverage(h4,start,end,TF.H4),H1:coverage(h1,start,end,TF.H1)},
    signalCount:signals.length,byDirection};
   console.log(JSON.stringify({event:"historical_market_complete",market:key,symbol,signals:signals.length}));
  }
 }finally{client.close();}
 const output=process.env.OUTPUT||path.join(getDataDir(),"five_market_historical_report.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"five_market_historical_backtest_complete",output,markets:Object.keys(report.markets)}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={ema,atr,latestClosed,trend,h4Setup,buildSignals,resolve,stats,coverage};

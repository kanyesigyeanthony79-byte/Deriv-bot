"use strict";
// Historical-only market-structure research for JD75/JD100 BUY.
// Confirmed pivots only: a pivot is usable after RIGHT bars have closed.
// No forward testing, alerts, orders, broker execution, or production writes.
const {connect}=require("./m15_expansion_backtest");
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const TF=3600,PAGE=1000,GAP=5000,ATR_N=14,HORIZON=48,LEFT=3,RIGHT=3;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){const m=new Map();for(const x of rows||[]){const c={epoch:+x.epoch,open:+x.open,high:+x.high,low:+x.low,close:+x.close};if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);}return [...m.values()].sort((a,b)=>a.epoch-b.epoch);}
async function history(client,symbol,start,end,clock){const all=[];let cursor=end;while(cursor>start){const wait=GAP-(Date.now()-clock.last);if(wait>0)await sleep(wait);let reply,err;for(let n=0;n<6;n++){try{clock.last=Date.now();reply=await client.ask({ticks_history:symbol,end:cursor,count:PAGE,adjust_start_time:1,granularity:TF,style:"candles"});if(!reply.error)break;err=new Error(reply.error.message||"history error");}catch(e){err=e;}if(!/rate limit|ticks_history_expensive/i.test(String(err?.message)))throw err;if(n===5)throw err;await sleep(12000*(n+1));}const batch=clean(reply.candles).filter(x=>x.epoch>=start&&x.epoch<=cursor);if(!batch.length)break;all.push(...batch);const first=batch[0].epoch;if(first<=start)break;cursor=first-TF;}return clean(all).filter(x=>x.epoch+TF<=end);}
function indicators(c){const atr=Array(c.length).fill(null),tr=[];for(let i=0;i<c.length;i++){tr[i]=i?Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)):c[i].high-c[i].low;if(i>=ATR_N)atr[i]=tr.slice(i-ATR_N+1,i+1).reduce((a,b)=>a+b,0)/ATR_N;}return {atr};}
function structure(c){
 const n=c.length,z=indicators(c),ph=Array(n).fill(null),pl=Array(n).fill(null);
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
  if(bos&&priorTrend!=="bullish"&&displacement)emit("choch_displacement",lastLow.price);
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
async function main(){const raw=Number(process.env.BACKTEST_DAYS||730),days=Number.isFinite(raw)?Math.max(365,Math.min(1460,raw)):730,end=Math.floor(Date.now()/1000),start=end-days*86400,client=await connect(),clock={last:0};const report={generatedAt:new Date().toISOString(),mode:"historical_only_market_structure_buy_study",requestedDays:days,timeframe:"H1",method:"confirmed 3-left/3-right pivots; pivot only available after three right-hand candles close",entry:"next H1 open after completed signal candle",target:"2R",holdingLimitH1:HORIZON,cooldownH1:12,splits:"50% train / 25% validation / 25% final holdout by candle time",sameCandleConflict:"ambiguous, excluded",forwardTesting:false,telegram:false,execution:false,productionMutation:false,markets:{}};
 try{const activeReply=await client.ask({active_symbols:"full"});if(activeReply.error)throw new Error(activeReply.error.message);for(const key of ["JD75","JD100"]){const found=(activeReply.active_symbols||[]).find(s=>String(s.underlying_symbol_name||s.display_name||"").toLowerCase().replace(/[^a-z0-9]/g,"")===(key==="JD75"?"jump75index":"jump100index"));if(!found){report.markets[key]={status:"symbol_not_found"};continue;}const symbol=found.underlying_symbol||found.symbol,c=await history(client,symbol,start,end,clock),families=structure(c),first=c[0]?.epoch??null,last=c.at(-1)?.epoch??null,span=first!==null&&last!==null?last-first:0,b1=first+span*.5,b2=first+span*.75,strategies={};for(const [name,ss] of Object.entries(families)){strategies[name]={train:stats(ss.filter(s=>s.epoch<b1)),validation:stats(ss.filter(s=>s.epoch>=b1&&s.epoch<b2)),holdout:stats(ss.filter(s=>s.epoch>=b2))};}report.markets[key]={status:c.length?"complete":"data_unavailable",displayName:found.underlying_symbol_name||found.display_name,symbol,candles:c.length,coverage:{firstEpoch:first,lastEpoch:last,actualDays:+(span/86400).toFixed(1),requestedDays:days},strategies};}}finally{client.close();}const out=process.env.OUTPUT||path.join(getDataDir(),"jd75_jd100_market_structure_report.json");fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({event:"market_structure_study_complete",output:out,markets:report.markets}));}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

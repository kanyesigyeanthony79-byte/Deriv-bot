"use strict";
// Collect and audit the available JD50 historical window in bounded chunks.
// Read-only market data. Reject any response containing candles outside its requested window.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const TF={D1:86400,H4:14400,H1:3600};
const FIRST=Date.UTC(2025,11,26)/1000;
const CHUNK_DAYS=30,WAIT_MS=12000;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function clean(rows){
 const m=new Map();
 for(const x of rows||[]){
  const c={epoch:+x.epoch,open:+x.open,high:+x.high,low:+x.low,close:+x.close};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);
 }
 return [...m.values()].sort((a,b)=>a.epoch-b.epoch);
}
async function main(){
 const now=Math.floor(Date.now()/1000);
 const client=await connect(),active=await client.ask({active_symbols:"full"});
 if(active.error)throw new Error(active.error.message);
 const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
 const found=(active.active_symbols||[]).find(x=>norm(x.underlying_symbol_name||x.display_name)==="jump50index");
 if(!found)throw new Error("JD50 symbol not found");
 const symbol=found.underlying_symbol||found.symbol;
 const report={generatedAt:new Date().toISOString(),symbol,firstRequestedEpoch:FIRST,firstRequestedISO:new Date(FIRST*1000).toISOString(),lastRequestedEpoch:now,lastRequestedISO:new Date(now*1000).toISOString(),chunkDays:CHUNK_DAYS,waitMs:WAIT_MS,timeframes:{}};
 let lastRequest=0;
 async function history(args){
  const wait=WAIT_MS-(Date.now()-lastRequest);if(wait>0)await sleep(wait);
  lastRequest=Date.now();
  let r=await client.ask({ticks_history:symbol,...args});
  if(r.error&&/rate limit/i.test(r.error.message)){
   await sleep(60000);lastRequest=Date.now();
   r=await client.ask({ticks_history:symbol,...args});
  }
  if(r.error)throw new Error(r.error.message);
  return r;
 }
 try{
  for(const [tf,g] of Object.entries(TF)){
   const merged=new Map(),windows=[];
   for(let a=FIRST;a<now;a+=CHUNK_DAYS*86400){
    const b=Math.min(now,a+CHUNK_DAYS*86400);
    const args={start:a,end:String(b),count:1000,granularity:g,style:"candles"};
    const r=await history(args),rows=clean(r.candles),outside=rows.filter(x=>x.epoch<a||x.epoch>b);
    windows.push({start:a,end:b,count:rows.length,first:rows[0]?.epoch??null,last:rows.at(-1)?.epoch??null,outsideCount:outside.length});
    if(outside.length)throw new Error(tf+" returned "+outside.length+" candles outside requested window "+a+".."+b);
    for(const x of rows)merged.set(x.epoch,x);
   }
   const rows=[...merged.values()].sort((a,b)=>a.epoch-b.epoch),gaps=[];
   for(let i=1;i<rows.length;i++){
    const delta=rows[i].epoch-rows[i-1].epoch;
    if(delta>g*1.5)gaps.push({from:rows[i-1].epoch,to:rows[i].epoch,seconds:delta});
   }
   report.timeframes[tf]={granularity:g,windows,candleCount:rows.length,firstEpoch:rows[0]?.epoch??null,lastEpoch:rows.at(-1)?.epoch??null,firstISO:rows[0]?new Date(rows[0].epoch*1000).toISOString():null,lastISO:rows.at(-1)?new Date(rows.at(-1).epoch*1000).toISOString():null,duplicateCount:windows.reduce((n,w)=>n+w.count,0)-rows.length,gapCount:gaps.length,maxGapSeconds:gaps.reduce((m,x)=>Math.max(m,x.seconds),0),gaps:gaps.slice(0,100),candles:rows};
  }
 }finally{client.close();}
 const output=path.join(getDataDir(),"jd50_available_history_audit.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"jd50_available_history_audit_complete",output,timeframes:Object.fromEntries(Object.entries(report.timeframes).map(([k,v])=>[k,{candleCount:v.candleCount,firstISO:v.firstISO,lastISO:v.lastISO,duplicateCount:v.duplicateCount,gapCount:v.gapCount,maxGapSeconds:v.maxGapSeconds}]))}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

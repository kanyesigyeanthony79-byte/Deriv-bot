"use strict";
// JD50 exact-window probe v4. Read-only; both start and end are explicit.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const TF={D1:86400,H4:14400,H1:3600};
const sleep=ms=>new Promise(r=>setTimeout(r,10000));
function clean(rows){
 const m=new Map();
 for(const x of rows||[]){
  const c={epoch:+x.epoch,open:+x.open,high:+x.high,low:+x.low,close:+x.close};
  if(Object.values(c).every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))m.set(c.epoch,c);
 }
 return [...m.values()].sort((a,b)=>a.epoch-b.epoch);
}
async function main(){
 const now=Math.floor(Date.now()/1000),start=now-730*86400;
 const client=await connect(),active=await client.ask({active_symbols:"full"});
 if(active.error)throw new Error(active.error.message);
 const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
 const found=(active.active_symbols||[]).find(x=>norm(x.underlying_symbol_name||x.display_name)==="jump50index");
 if(!found)throw new Error("JD50 symbol not found");
 const symbol=found.underlying_symbol||found.symbol;
 const report={generatedAt:new Date().toISOString(),symbol,start,now,probes:[]};
 try{
  for(const [tf,g] of Object.entries(TF)){
   for(const [label,a,b] of [
    ["oldest_60d",start,start+60*86400],
    ["middle_60d",start+335*86400,start+395*86400],
    ["latest_60d",now-60*86400,now]
   ]){
    await sleep();
    const args={start:a,end:String(b),count:1000,granularity:g,style:"candles"};
    const r=await client.ask({ticks_history:symbol,...args});
    const rows=clean(r.candles);
    report.probes.push({label:tf+"_"+label,args,error:r.error||null,echo_req:r.echo_req||null,count:rows.length,
     firstEpoch:rows[0]?.epoch??null,lastEpoch:rows.at(-1)?.epoch??null,
     firstISO:rows[0]?new Date(rows[0].epoch*1000).toISOString():null,
     lastISO:rows.at(-1)?new Date(rows.at(-1).epoch*1000).toISOString():null,
     withinRequestedWindow:rows.length>0&&rows[0].epoch>=a&&rows.at(-1).epoch<=b});
   }
  }
 }finally{client.close();}
 const output=path.join(getDataDir(),"jd50_history_range_probe_v4.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"jd50_history_probe_v4_complete",output,probes:report.probes}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

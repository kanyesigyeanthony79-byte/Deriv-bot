"use strict";
// JD50 history-range probe v2. Read-only market-data requests; no trading or production writes.
// Crucial: do NOT enable adjust_start_time; verify exact requested date ranges.
const fs=require("node:fs"),path=require("node:path");
const {getDataDir}=require("./scanner_data_dir");
const {connect}=require("./m15_expansion_backtest");
const TF={D1:86400,H4:14400,H1:3600};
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
 const days=730,end=Math.floor(Date.now()/1000),start=end-days*86400;
 const client=await connect(),active=await client.ask({active_symbols:"full"});
 if(active.error)throw new Error(active.error.message);
 const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
 const found=(active.active_symbols||[]).find(x=>norm(x.underlying_symbol_name||x.display_name)==="jump50index");
 if(!found)throw new Error("JD50 symbol not found");
 const symbol=found.underlying_symbol||found.symbol;
 const report={generatedAt:new Date().toISOString(),symbol,requestedDays:days,start,end,adjustStartTime:"omitted/default 0",probes:[]};
 let last=0;
 async function ask(label,args){
  const wait=10000-(Date.now()-last);if(wait>0)await sleep(wait);
  last=Date.now();
  const r=await client.ask({ticks_history:symbol,style:"candles",...args});
  const rows=clean(r.candles);
  report.probes.push({label,args,error:r.error||null,echo_req:r.echo_req||null,count:rows.length,
   firstEpoch:rows[0]?.epoch??null,lastEpoch:rows.at(-1)?.epoch??null,
   firstISO:rows[0]?new Date(rows[0].epoch*1000).toISOString():null,
   lastISO:rows.at(-1)?new Date(rows.at(-1).epoch*1000).toISOString():null,
   requestedEndEpoch:args.end??null,
   returnedBeyondRequestedEnd:args.end!=null&&rows.length>0&&rows.at(-1).epoch>args.end});
 }
 try{
  for(const [tf,g] of Object.entries(TF)){
   await ask(tf+"_range_count5000_no_adjust",{start,end,count:5000,granularity:g});
   await ask(tf+"_older_window_count1000_no_adjust",{end:start+60*86400,count:1000,granularity:g});
   await ask(tf+"_middle_window_count1000_no_adjust",{end:start+365*86400,count:1000,granularity:g});
  }
 }finally{client.close();}
 const output=path.join(getDataDir(),"jd50_history_range_probe.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"jd50_history_probe_v2_complete",output,probes:report.probes}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

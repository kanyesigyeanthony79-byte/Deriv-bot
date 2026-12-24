"use strict";
// Diagnostic only: compare Deriv ticks_history request shapes at fixed historical windows.
// No strategy evaluation, Telegram, orders, forward testing, or production writes.
const { connect } = require("./m15_expansion_backtest");
const fs = require("node:fs");
const path = require("node:path");
const { getDataDir } = require("./scanner_data_dir");
const TF = 3600, COUNT = 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const now = Math.floor(Date.now()/1000), client = await connect();
  const windows = [
    { id:"2024_dec", start:now-730*86400, end:now-723*86400 },
    { id:"2025_nov", start:now-400*86400, end:now-393*86400 },
    { id:"2026_recent", start:now-7*86400, end:now }
  ];
  const report = {
    generatedAt:new Date().toISOString(),
    mode:"historical_request_semantics_diagnostic_only",
    timeframe:"H1",
    safety:{historicalOnly:true,strategyEvaluation:false,forwardTesting:false,telegram:false,orderExecution:false,productionMutation:false},
    markets:{}
  };
  try {
    const active=await client.ask({active_symbols:"full"});
    if(active.error) throw new Error(active.error.message);
    for(const key of ["JD75","JD100"]) {
      const row=(active.active_symbols||[]).find(s=>(s.underlying_symbol||s.symbol)===key);
      if(!row){report.markets[key]={status:"symbol_not_found"};continue;}
      const symbol=row.underlying_symbol||row.symbol, tests=[];
      for(const w of windows) {
        const variants=[
          {id:"end_string_count_no_adjust",payload:{ticks_history:symbol,end:String(w.end),count:COUNT,granularity:TF,style:"candles"}},
          {id:"end_number_count_no_adjust",payload:{ticks_history:symbol,end:w.end,count:COUNT,granularity:TF,style:"candles"}},
          {id:"start_end_count_no_adjust",payload:{ticks_history:symbol,start:w.start,end:String(w.end),count:COUNT,granularity:TF,style:"candles"}},
          {id:"end_string_count_adjust",payload:{ticks_history:symbol,end:String(w.end),count:COUNT,adjust_start_time:1,granularity:TF,style:"candles"}}
        ];
        for(const v of variants) {
          const r=await client.ask(v.payload);
          const cs=(r.candles||[]).map(c=>Number(c.epoch)).filter(Number.isFinite).sort((a,b)=>a-b);
          tests.push({window:w.id,requestedStart:new Date(w.start*1000).toISOString(),requestedEnd:new Date(w.end*1000).toISOString(),variant:v.id,error:r.error?{code:r.error.code||null,message:r.error.message||null}:null,count:cs.length,firstEpoch:cs[0]||null,lastEpoch:cs.at(-1)||null,firstAt:cs[0]?new Date(cs[0]*1000).toISOString():null,lastAt:cs.length?new Date(cs.at(-1)*1000).toISOString():null,echoRequest:r.echo_req||null});
          await sleep(1500);
        }
      }
      report.markets[key]={status:"tested",symbol,tests};
    }
  } finally { client.close(); }
  const output=process.env.OUTPUT||path.join(getDataDir(),"jd75_jd100_history_request_semantics.json");
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({event:"history_request_semantics_complete",output,markets:Object.fromEntries(Object.entries(report.markets).map(([k,v])=>[k,{status:v.status,tests:(v.tests||[]).map(t=>({window:t.window,variant:t.variant,count:t.count,firstAt:t.firstAt,lastAt:t.lastAt,error:t.error}))}]))},null,2));
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});

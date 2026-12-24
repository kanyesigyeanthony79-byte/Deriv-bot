"use strict";
// Historical-only baseline replay for the agreed non-Jump markets.
// Reuses the production evaluator in an isolated read-only research process.
// No Telegram, orders, production journal writes, or forward testing.
const fs=require("node:fs");
const path=require("node:path");
const {connect,fetchCandles,summarizeCoverage,backtestMarket,summarizeTrades}=require("./m15_expansion_backtest");
const summarizeByDirection=trades=>({BUY:summarizeTrades(trades.filter(t=>t.direction==="BUY")),SELL:summarizeTrades(trades.filter(t=>t.direction==="SELL"))});
const {getDataDir}=require("./scanner_data_dir");
const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
const days=Math.max(90,Math.min(730,Number(process.env.BACKTEST_DAYS||365)));
const endEpoch=Math.floor(Date.now()/1000),startEpoch=endEpoch-days*86400;
const targets=[
  {id:"R_50",name:"Volatility 50 Index",match:s=>s==="R_50"||norm(s)==="volatility50index"},
  {id:"R_10",name:"Volatility 10 Index",match:s=>s==="R_10"||norm(s)==="volatility10index"},
  {id:"VOLSWITCH_HIGH_VOL",name:"VolSwitch High Vol",match:s=>norm(s).includes("volswitch")&&(/high.?vol|high.?volatility/.test(String(s).toLowerCase()))}
];
async function main(){
 const client=await connect();
 const report={generatedAt:new Date().toISOString(),mode:"historical_only_baseline_replay",timeframe:"M15",requestedDays:days,window:{startEpoch,endEpoch},entry:"next M15 candle open after completed signal candle",method:"existing engine.evaluate EMA20/EMA50 + RSI14 + ATR14 score rules; isolated per-market replay",safety:{historicalOnly:true,forwardTesting:false,telegram:false,orderExecution:false,productionMutation:false},markets:{}};
 try{
  const a=await client.ask({active_symbols:"full"});
  if(a.error)throw new Error(a.error.message||"active_symbols failed");
  const symbols=a.active_symbols||[];
  for(const t of targets){
   const matches=symbols.filter(x=>t.match(x.underlying_symbol||x.symbol)||t.id==="VOLSWITCH_HIGH_VOL"&&t.match(x.underlying_symbol_name||x.display_name));
   const unique=[...new Map(matches.map(x=>[(x.underlying_symbol||x.symbol),x])).values()];
   if(unique.length!==1){
    report.markets[t.id]={status:unique.length?"symbol_ambiguous":"symbol_not_found",expectedName:t.name,candidates:unique.map(x=>({symbol:x.underlying_symbol||x.symbol,name:x.underlying_symbol_name||x.display_name}))};
    continue;
   }
   const m=unique[0],symbol=m.underlying_symbol||m.symbol,name=m.underlying_symbol_name||m.display_name||t.name;
   const candles=await fetchCandles(client,symbol,{startEpoch,endEpoch});
   const dataQuality=summarizeCoverage(candles,startEpoch,endEpoch);
   const replay=backtestMarket({marketId:t.id,marketName:name,candles});
   report.markets[t.id]={status:dataQuality.coveragePct!==null&&dataQuality.coveragePct>=95?"replayed":"incomplete_history",symbol,name,dataQuality,tradeSummary:replay.summary,directionSummary:summarizeByDirection(replay.trades),trades:replay.trades};
  }
 }finally{client.close();}
 const output=process.env.OUTPUT||path.join(getDataDir(),"agreed_markets_baseline_report.json");
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"agreed_markets_baseline_complete",output,markets:Object.fromEntries(Object.entries(report.markets).map(([k,v])=>[k,{status:v.status,symbol:v.symbol||null,dataQuality:v.dataQuality||null,tradeSummary:v.tradeSummary||null,candidates:v.candidates||[]}]))},null,2));
}
main().catch(e=>{console.error(JSON.stringify({event:"agreed_markets_baseline_failed",error:e.message}));process.exitCode=1;});

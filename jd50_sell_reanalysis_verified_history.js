"use strict";
// Re-analyse the verified JD50 audit artifact without making any new market-data requests.
// Historical-only: no Telegram, execution, or production changes.
const fs=require("node:fs"),path=require("node:path");
const baseline=require("./five_market_historical_backtest");
const diagnostic=require("./jd50_sell_regime_entry_exit_research");
function main(){
 const input=process.env.INPUT||path.join(__dirname,"data","jd50_available_history_audit.json");
 const source=JSON.parse(fs.readFileSync(input,"utf8"));
 const get=tf=>source.timeframes?.[tf]?.candles;
 const d1=get("D1"),h4=get("H4"),h1=get("H1");
 if(![d1,h4,h1].every(Array.isArray))throw new Error("Audit artifact missing D1/H4/H1 candles");
 for(const [tf,rows] of Object.entries({D1:d1,H4:h4,H1:h1})){
  if(rows.length<100)throw new Error(tf+" coverage too small");
  const meta=source.timeframes[tf];
  if(meta.gapCount!==0||meta.duplicateCount<0)throw new Error(tf+" audit failed quality checks");
  for(let i=1;i<rows.length;i++){
   if(rows[i].epoch<=rows[i-1].epoch)throw new Error(tf+" candles are not strictly chronological");
  }
 }
 const signals=baseline.buildSignals(d1,h4,h1).filter(s=>s.direction==="SELL");
 const analysis=diagnostic.analyze(signals,h4);
 const report={
  generatedAt:new Date().toISOString(),
  mode:"historical_only_jd50_sell_reanalysis_of_verified_available_data",
  market:"JD50",
  source:{artifact:"jd50-available-history-audit",generatedAt:source.generatedAt,
   symbol:source.symbol,firstRequestedISO:source.firstRequestedISO,lastRequestedISO:source.lastRequestedISO},
  coverage:Object.fromEntries(["D1","H4","H1"].map(tf=>[tf,{
   candles:source.timeframes[tf].candleCount,
   firstISO:source.timeframes[tf].firstISO,lastISO:source.timeframes[tf].lastISO,
   gaps:source.timeframes[tf].gapCount,duplicatesRemoved:source.timeframes[tf].duplicateCount
  }])),
  signalCount:signals.length,
  analysis,
  safeguards:{historicalOnly:true,completedCandlesOnly:true,noLookahead:true,forwardTesting:false,
   telegram:false,execution:false,productionMutation:false}
 };
 const output=process.env.OUTPUT||path.join(__dirname,"jd50_sell_reanalysis_verified_report.json");
 fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"jd50_verified_history_reanalysis_complete",output,
  coverage:report.coverage,signalCount:report.signalCount,
  training:analysis.training,holdout:analysis.holdout,targetGrid:analysis.targetGrid}));
}
if(require.main===module)main();

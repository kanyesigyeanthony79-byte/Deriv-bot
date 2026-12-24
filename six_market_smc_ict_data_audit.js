"use strict";
// Stage 1: historical M15 data audit for the six-market SMC/ICT research.
// This only resolves symbols and audits candles. No strategy signals are emitted.
const fs = require("node:fs");
const path = require("node:path");
const { connect, fetchCandles, summarizeCoverage } = require("./m15_expansion_backtest");
const { getDataDir } = require("./scanner_data_dir");

const targets = [
  { id: "R_10", name: "Volatility 10 Index", match: s => s === "R_10" || norm(s) === "volatility10index" },
  { id: "R_25", name: "Volatility 25 Index", match: s => s === "R_25" || norm(s) === "volatility25index" },
  { id: "R_50", name: "Volatility 50 Index", match: s => s === "R_50" || norm(s) === "volatility50index" },
  { id: "R_75", name: "Volatility 75 Index", match: s => s === "R_75" || norm(s) === "volatility75index" },
  { id: "JD100", name: "Jump 100 Index", match: s => s === "JD100" || norm(s) === "jump100index" },
  { id: "JD50", name: "Jump 50 Index", match: s => s === "JD50" || norm(s) === "jump50index" }
];
function norm(v) { return String(v || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }
function persistReport(report, output) {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
}
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms); })])
    .finally(() => clearTimeout(timer));
}
function candleDiagnostics(rows, start, end) {
  const sorted = [...rows].sort((a,b) => a.epoch-b.epoch);
  const seen = new Set();
  let invalid = 0, duplicates = 0, gaps = 0, largestGap = 0;
  for (let i=0;i<sorted.length;i++) {
    const c=sorted[i];
    if (![c.epoch,c.open,c.high,c.low,c.close].every(Number.isFinite) ||
        c.high < Math.max(c.open,c.close) || c.low > Math.min(c.open,c.close)) invalid++;
    if (seen.has(c.epoch)) duplicates++; seen.add(c.epoch);
    if (i) { const d=(c.epoch-sorted[i-1].epoch)/900; if (d>1) { gaps += Math.round(d)-1; largestGap=Math.max(largestGap,Math.round(d)-1); } }
  }
  return { invalidOhlc:invalid, duplicateEpochs:duplicates, missingM15Slots:gaps, largestGapM15Slots:largestGap,
    firstEpoch:sorted[0]?.epoch ?? null, lastEpoch:sorted.at(-1)?.epoch ?? null,
    actualSpanDays:sorted.length>1?+((sorted.at(-1).epoch-sorted[0].epoch)/86400).toFixed(2):0 };
}
async function main() {
  const days=Math.max(90,Math.min(730,Number(process.env.BACKTEST_DAYS||90)));
  const endEpoch=Math.floor(Date.now()/1000), startEpoch=endEpoch-days*86400;
  const report={generatedAt:new Date().toISOString(),mode:"six_market_historical_m15_data_audit",timeframe:"M15",
    requestedDays:days,window:{startEpoch,endEpoch},strategyBacktestStarted:false,
    safety:{historicalOnly:true,forwardTesting:false,telegram:false,orderExecution:false,productionMutation:false},markets:{}};
  const client=await connect();
  try {
    const response=await client.ask({active_symbols:"full"});
    if(response.error) throw new Error(response.error.message||"active_symbols failed");
    const symbols=response.active_symbols||[];
    for(const t of targets) {
      const matches=symbols.filter(x=>t.match(x.underlying_symbol||x.symbol)||t.match(x.underlying_symbol_name||x.display_name));
      const unique=[...new Map(matches.map(x=>[(x.underlying_symbol||x.symbol),x])).values()];
      if(unique.length!==1) {
        report.markets[t.id]={status:unique.length?"symbol_ambiguous":"symbol_not_found",
          expectedName:t.name,candidates:unique.map(x=>({symbol:x.underlying_symbol||x.symbol,name:x.underlying_symbol_name||x.display_name}))};
        continue;
      }
      const m=unique[0],symbol=m.underlying_symbol||m.symbol;
      console.log(JSON.stringify({event:"market_fetch_started",market:t.id,symbol,days}));
      let candles;
      try {
        candles=await withTimeout(fetchCandles(client,symbol,{startEpoch,endEpoch,onProgress:progress=>console.log(JSON.stringify({event:"market_fetch_progress",market:t.id,...progress}))}),180000,`${t.id} candle collection`);
      } catch (error) {
        report.markets[t.id]={status:"collection_failed",symbol,error:error.message};
        report.lastCompletedMarket=Object.keys(report.markets).filter(k=>report.markets[k].status==="data_ready_for_strategy_tests"||report.markets[k].status==="coverage_or_quality_review").at(-1)||null;
        report.collectionStopped=true;
        report.stopReason=error.message;
        persistReport(report,output);
        console.error(JSON.stringify({event:"market_fetch_failed",market:t.id,error:error.message}));
        timedOut=true;
        client.close();
        break;
      }
      const coverage=summarizeCoverage(candles,startEpoch,endEpoch,900);
      const quality=candleDiagnostics(candles,startEpoch,endEpoch);
      const candleDir=path.join(path.dirname(process.env.OUTPUT||path.join(getDataDir(),"six_market_smc_ict_data_audit.json")),"candles");
      fs.mkdirSync(candleDir,{recursive:true});
      fs.writeFileSync(path.join(candleDir,`${t.id}_M15.json`),JSON.stringify(candles));
      console.log(JSON.stringify({event:"market_fetch_completed",market:t.id,candles:candles.length,coveragePct:coverage.coveragePct,actualSpanDays:quality.actualSpanDays}));
      report.markets[t.id]={status:coverage.coveragePct>=95&&quality.invalidOhlc===0&&quality.duplicateEpochs===0?"data_ready_for_strategy_tests":"coverage_or_quality_review",
        symbol,name:m.underlying_symbol_name||m.display_name||t.name,coverage,quality};
      report.lastCompletedMarket=t.id;
      persistReport(report,output);
      console.log(JSON.stringify({event:"market_audit_checkpoint_saved",market:t.id,output}));
    }
  } finally { client.close(); }
  const output=process.env.OUTPUT||path.join(getDataDir(),"six_market_smc_ict_data_audit.json");
  persistReport(report,output);
  console.log(JSON.stringify({event:report.collectionStopped?"six_market_m15_data_audit_partial":"six_market_m15_data_audit_complete",output,markets:Object.fromEntries(
    Object.entries(report.markets).map(([k,v])=>[k,{status:v.status,symbol:v.symbol||null,coveragePct:v.coverage?.coveragePct??null,actualSpanDays:v.quality?.actualSpanDays??null,missingM15Slots:v.quality?.missingM15Slots??null}]))},null,2));
  if(report.collectionStopped) process.exitCode=2;
}
main().catch(e=>{console.error(JSON.stringify({event:"six_market_m15_data_audit_failed",error:e.message}));process.exitCode=1;});

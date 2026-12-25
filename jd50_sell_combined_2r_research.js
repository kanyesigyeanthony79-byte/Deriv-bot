"use strict";

// JD50 SELL-only historical research. No production imports except the frozen
// baseline signal/replay helpers; no Telegram, orders, subscriptions or writes.
const fs = require("node:fs");
const path = require("node:path");
const { getDataDir } = require("./scanner_data_dir");
const { connect } = require("./m15_expansion_backtest");
const baseline = require("./five_market_historical_backtest");
const { structureAt } = require("./market_structure_shadow");

const SYMBOL_NAME = "Jump 50 Index";
const TF = { D1: 86400, H4: 14400, H1: 3600, M15: 900 };
const PAGE = 1000, GAP = 12000, RETRIES = 5;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function clean(rows) {
  const map = new Map();
  for (const x of rows || []) {
    const c = { epoch: Number(x.epoch), open: Number(x.open), high: Number(x.high),
      low: Number(x.low), close: Number(x.close) };
    if (Object.values(c).every(Number.isFinite) &&
        c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close))
      map.set(c.epoch, c);
  }
  return [...map.values()].sort((a,b) => a.epoch-b.epoch);
}

async function history(client, symbol, granularity, start, end, clock) {
  const all = [];
  let cursor = end;
  while (cursor > start) {
    const wait = GAP - (Date.now() - clock.last);
    if (wait > 0) await sleep(wait);
    let reply, error;
    for (let attempt=0; attempt<=RETRIES; attempt++) {
      try {
        clock.last = Date.now();
        reply = await client.ask({ ticks_history:symbol, end:cursor, count:PAGE,
          adjust_start_time:1, granularity, style:"candles" });
        if (!reply.error) break;
        error = new Error(reply.error.message || "Deriv history error");
      } catch (e) { error = e; }
      if (!/rate limit|ticks_history_expensive|too many requests/i.test(String(error?.message)))
        throw error;
      if (attempt === RETRIES) throw error;
      await sleep(15000 * (attempt+1));
    }
    const batch = clean(reply.candles).filter(c => c.epoch>=start && c.epoch<=cursor);
    if (!batch.length) break;
    all.push(...batch);
    const first = batch[0].epoch;
    if (first <= start) break;
    cursor = first - granularity;
  }
  return clean(all).filter(c => c.epoch + granularity <= end);
}

function latestClosed(rows, tf, cutoff) {
  let lo=0, hi=rows.length-1, answer=-1;
  while (lo<=hi) {
    const mid=(lo+hi)>>1;
    if (rows[mid].epoch+tf<=cutoff) { answer=mid; lo=mid+1; }
    else hi=mid-1;
  }
  return answer;
}

function atrAt(rows, index, period=14) {
  if (index < period) return null;
  const tr=[];
  for (let i=index-period+1; i<=index; i++) {
    const p=rows[i-1], c=rows[i];
    tr.push(Math.max(c.high-c.low, Math.abs(c.high-p.close), Math.abs(c.low-p.close)));
  }
  return tr.reduce((a,b)=>a+b,0)/tr.length;
}

function bearishSweep(rows, index, lookback=20, recent=4) {
  for (let i=index; i>=Math.max(lookback,index-recent+1); i--) {
    const prior=rows.slice(i-lookback,i);
    if (prior.length!==lookback) continue;
    const high=Math.max(...prior.map(c=>c.high));
    const c=rows[i];
    if (c.high>high && c.close<high) return { index:i, epoch:c.epoch, level:high };
  }
  return null;
}

function sweepSequence(rows, endIndex) {
  const sweep=bearishSweep(rows,endIndex);
  if (!sweep) return null;
  let displacement=null;
  for (let i=sweep.index+1; i<=endIndex; i++) {
    const c=rows[i], a=atrAt(rows,i), range=c.high-c.low;
    if (!a || !range) continue;
    const body=Math.abs(c.close-c.open);
    if (c.close<c.open && body>=a && c.close<=c.low+range*0.25) {
      displacement={index:i,epoch:c.epoch,level:c.low,atr:a,bodyAtr:+(body/a).toFixed(3)};
      break;
    }
  }
  if (!displacement) return { sweep, displacement:null, retest:null };
  let retest=null;
  for (let i=displacement.index+1; i<=endIndex; i++) {
    const c=rows[i], tolerance=displacement.atr*0.15;
    const touches=c.high>=displacement.level-tolerance &&
                  c.low<=displacement.level+tolerance;
    if (touches && c.close<c.open && c.close<displacement.level) {
      retest={index:i,epoch:c.epoch,close:c.close};
      break;
    }
  }
  return { sweep, displacement, retest };
}

function bearishContext(rows, tf, cutoff) {
  const i=latestClosed(rows,tf,cutoff);
  if (i<0) return { ok:false, bias:"UNKNOWN", event:"UNKNOWN" };
  const state=structureAt(rows,i,{left:3,right:3});
  return { ok:state.bias==="BEARISH" || state.event==="BEARISH_BOS" ||
                   state.event==="BEARISH_CHOCH", bias:state.bias, event:state.event };
}

function buildVariants(signals, d1,h4,m15) {
  const out={ baseline:[], sweep:[], structure:[], sweep_displacement:[],
    sweep_displacement_retest:[], combined:[] };
  const audit={ signals:signals.length, sweep:0, structure:0,
    sweepDisplacement:0, sweepDisplacementRetest:0, combined:0,
    missingM15:0, missingH4:0 };
  for (const s of signals) {
    const cutoff=s.epoch+TF.H1;
    const mi=latestClosed(m15,TF.M15,cutoff);
    const hi=latestClosed(h4,TF.H4,cutoff);
    if (mi<0) audit.missingM15++;
    if (hi<0) audit.missingH4++;
    const seq=mi<0?null:sweepSequence(m15,mi);
    const hasSweep=!!seq?.sweep;
    const hasDisplacement=!!seq?.displacement;
    const hasRetest=!!seq?.retest;
    const h4Context=bearishContext(h4,TF.H4,cutoff);
    const m15Context=mi<0?{ok:false,bias:"UNKNOWN",event:"UNKNOWN"}:
      bearishContext(m15,TF.M15,cutoff);
    const structure=h4Context.ok && m15Context.ok;
    out.baseline.push(s);
    if (hasSweep) { out.sweep.push(s); audit.sweep++; }
    if (structure) { out.structure.push(s); audit.structure++; }
    if (hasSweep && hasDisplacement) { out.sweep_displacement.push(s); audit.sweepDisplacement++; }
    if (hasSweep && hasDisplacement && hasRetest) {
      out.sweep_displacement_retest.push(s); audit.sweepDisplacementRetest++;
    }
    if (structure && hasSweep && hasDisplacement && hasRetest) {
      out.combined.push(s); audit.combined++;
    }
  }
  return { out, audit };
}

function tradeStats(rows, stopAtr=1.5, targetR=2) {
  const outcomes=rows.map(s=>baseline.resolve(s,stopAtr,targetR));
  const resolved=outcomes.map((outcome,i)=>({outcome,epoch:rows[i].epoch}))
    .filter(x=>x.outcome==="TP"||x.outcome==="SL").sort((a,b)=>a.epoch-b.epoch);
  const wins=resolved.filter(x=>x.outcome==="TP").length;
  const losses=resolved.length-wins;
  const returns=resolved.map(x=>x.outcome==="TP"?targetR:-1);
  let equity=0, peak=0, maxDD=0, streak=0, maxStreak=0;
  for (const r of returns) {
    equity+=r; peak=Math.max(peak,equity); maxDD=Math.max(maxDD,peak-equity);
    if (r<0) { streak++; maxStreak=Math.max(maxStreak,streak); } else streak=0;
  }
  return { signals:rows.length, resolved:resolved.length, wins, losses,
    winRatePct:resolved.length?+(100*wins/resolved.length).toFixed(2):null,
    expectancyR:resolved.length?+((wins*targetR-losses)/resolved.length).toFixed(4):null,
    totalR:+(wins*targetR-losses).toFixed(3), maxDrawdownR:+maxDD.toFixed(3),
    longestLosingStreak:maxStreak,
    ambiguous:outcomes.filter(x=>x==="AMBIGUOUS").length,
    timeouts:outcomes.filter(x=>x==="TIMEOUT").length };
}

function compare(variants) {
  const base=variants.baseline;
  const split=base.length?base[Math.floor(base.length*0.6)].epoch:0;
  const result={splitEpoch:split,trainingSignals:base.filter(s=>s.epoch<split).length,
    holdoutSignals:base.filter(s=>s.epoch>=split).length,variants:{}};
  for (const [name,rows] of Object.entries(variants)) {
    const training=rows.filter(s=>s.epoch<split), holdout=rows.filter(s=>s.epoch>=split);
    result.variants[name]={training:tradeStats(training),holdout:tradeStats(holdout)};
  }
  return result;
}

async function main() {
  const days=Math.max(365,Number(process.env.BACKTEST_DAYS||365));
  const end=Math.floor(Date.now()/1000), start=end-days*86400;
  const client=await connect(), clock={last:0};
  const report={generatedAt:new Date().toISOString(),market:"JD50",displayName:SYMBOL_NAME,
    mode:"historical_only_jd50_sell_combined_2r",
    window:{startEpoch:start,endEpoch:end,requestedDays:days},
    fixedRules:{direction:"SELL",stopAtr:1.5,targetR:2,entry:"next H1 candle open",
      holdH1Candles:96,split:"60% training / 40% holdout based on baseline SELL timestamps",
      sweep:"M15 takes prior 20-bar high and closes back below; within last 4 fully closed M15 bars",
      displacement:"After sweep, bearish body >= 1.0 ATR(14), close in bottom 25% of candle",
      retest:"After displacement, M15 retests displacement low within 0.15 ATR and closes bearish below it",
      structure:"H4 and M15 confirmed 3-left/3-right pivot structure bearish or bearish BOS/CHoCH",
      ambiguity:"same candle stop and target = ambiguous, excluded",
      safeguards:{historicalOnly:true,completedCandlesOnly:true,noLookahead:true,
        forwardTesting:false,telegram:false,execution:false,productionMutation:false}},
    results:null };
  try {
    const active=await client.ask({active_symbols:"full"});
    if (active.error) throw new Error(active.error.message);
    const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
    const symbolRow=(active.active_symbols||[]).find(x=>
      norm(x.underlying_symbol_name||x.display_name)===norm(SYMBOL_NAME));
    if (!symbolRow) throw new Error("JD50 symbol not found in active_symbols");
    const symbol=symbolRow.underlying_symbol||symbolRow.symbol;
    const d1=await history(client,symbol,TF.D1,start,end,clock);
    const h4=await history(client,symbol,TF.H4,start,end,clock);
    const h1=await history(client,symbol,TF.H1,start,end,clock);
    const m15=await history(client,symbol,TF.M15,start,end,clock);
    const all=baseline.buildSignals(d1,h4,h1).filter(s=>s.direction==="SELL");
    const {out,audit}=buildVariants(all,d1,h4,m15);
    report.symbol=symbol;
    report.coverage={D1:d1.length,H4:h4.length,H1:h1.length,M15:m15.length,
      firstM15:m15[0]?.epoch??null,lastM15:m15.at(-1)?.epoch??null};
    report.audit=audit;
    report.results=compare(out);
  } finally { client.close(); }
  const output=process.env.OUTPUT||path.join(getDataDir(),"jd50_sell_combined_2r_report.json");
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({event:"jd50_sell_2r_research_complete",output,
    audit:report.audit,results:report.results}));
}
if (require.main===module) main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
module.exports={clean,latestClosed,atrAt,bearishSweep,sweepSequence,bearishContext,
  buildVariants,tradeStats,compare};

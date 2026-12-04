"use strict";
// Frozen R75 Definition-B transfer study. Public candles only; no Telegram or execution.
const fs = require("node:fs");
const path = require("node:path");
const ENDPOINT = "wss://api.derivws.com/trading/v1/options/ws/public";
const MARKETS = ["JD75", "1HZ10V", "1HZ75V", "R_100"];
const REFERENCE_MARKET = "R_75";
const DAYS = Number(process.env.TRANSFER_DAYS || 60);
const PAGE = 900;
const OUT = path.join(__dirname, "..", "research", "r75-countertrend-transfer");
if (!Number.isInteger(DAYS) || DAYS < 30 || DAYS > 90) throw new Error("TRANSFER_DAYS must be 30-90.");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(ENDPOINT), pending = new Map(); let seq = 0;
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error("WebSocket connection timeout")); }, 20000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      ws.addEventListener("message", ev => {
        let p; try { p = JSON.parse(String(ev.data)); } catch { return; }
        const w = pending.get(p.req_id); if (!w) return;
        pending.delete(p.req_id); clearTimeout(w.timer);
        p.error ? w.reject(new Error(p.error.message || "Deriv API error")) : w.resolve(p);
      });
      ws.addEventListener("close", () => { for (const w of pending.values()) { clearTimeout(w.timer); w.reject(new Error("WebSocket closed")); } pending.clear(); });
      resolve({ ask(payload) { return new Promise((res, rej) => {
        const id = ++seq, t = setTimeout(() => { pending.delete(id); rej(new Error("Request timeout")); }, 30000);
        pending.set(id, {resolve:res,reject:rej,timer:t}); ws.send(JSON.stringify({...payload,req_id:id}));
      }); }, close() { try { ws.close(); } catch {} } });
    });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("WebSocket error")); }, {once:true});
  });
}
function atr(c, i, period=14) {
  if (i < period) return null;
  let sum=0;
  for(let k=i-period+1;k<=i;k++){ const p=c[k-1], x=c[k]; sum+=Math.max(x.high-x.low,Math.abs(x.high-p.close),Math.abs(x.low-p.close)); }
  const a=sum/period; return a>0?a:null;
}
function summarize(candles) {
  const raw=[];
  for(let i=20;i<candles.length-24;i++){
    const p=candles.slice(i-4,i-1), confirm=candles[i-1], entryBar=candles[i];
    const hi=Math.max(...p.map(x=>x.high)), lo=Math.min(...p.map(x=>x.low));
    const net=p[2].close-p[0].open, dir=net<0?"BUY":net>0?"SELL":null;
    if(!dir) continue;
    const pass=dir==="BUY"?confirm.close>hi:confirm.close<lo;
    if(!pass) continue;
    const a=atr(candles,i-1); if(!a) continue;
    const entry=entryBar.open, emaK=2/21; let ema=candles[0].close;
    for(let j=1;j<=i-1;j++) ema=candles[j].close*emaK+ema*(1-emaK);
    const future=candles.slice(i,i+24), sign=dir==="BUY"?1:-1;
    const excursion=(bars)=>({mfe:Math.max(0,...bars.map(x=>sign>0?x.high-entry:entry-x.low))/a,mae:Math.max(0,...bars.map(x=>sign>0?entry-x.low:x.high-entry))/a});
    const full=excursion(future);
    const horizons=Object.fromEntries([3,6,12,24].map(h=>{const v=excursion(future.slice(0,h));return [h,{mfeAtr:v.mfe,maeAtr:v.mae}];}));
    raw.push({epoch:confirm.epoch,direction:dir,entry,atr:a,ema20ExtensionAtr:Math.abs(entry-ema)/a,ema20ExtensionPass:Math.abs(entry-ema)/a<=1.25,mfeAtr:full.mfe,maeAtr:full.mae,hit4Atr:full.mfe>=4,horizons});
  }
  // One observation per non-overlapping 24-candle outcome window.
  const nonOverlap=[]; let nextAllowed=-Infinity;
  for(const x of raw){ if(x.epoch>=nextAllowed){ nonOverlap.push(x); nextAllowed=x.epoch+25*900; } }
  const stats=rows=>{
    const n=rows.length, hits=rows.filter(x=>x.hit4Atr).length;
    const mean=k=>n?rows.reduce((s,x)=>s+x[k],0)/n:null;
    return {signals:n,hit4Atr:hits,hitRatePct:n?Number((100*hits/n).toFixed(2)):null,meanMfeAtr:n?Number(mean("mfeAtr").toFixed(3)):null,meanMaeAtr:n?Number(mean("maeAtr").toFixed(3)):null,ema20Pass:rows.filter(x=>x.ema20ExtensionPass).length,ema20Fail:rows.filter(x=>!x.ema20ExtensionPass).length};
  };
  const horizonSummary=Object.fromEntries([3,6,12,24].map(h=>{
    const vals=nonOverlap.map(x=>x.horizons[h]), n=vals.length;
    const median=k=>n?Number([...vals.map(v=>v[k])].sort((a,b)=>a-b)[Math.floor(n/2)].toFixed(3)):null;
    return [h,{signals:n,hit1Atr:n?vals.filter(v=>v.mfeAtr>=1).length:0,hit1_5Atr:n?vals.filter(v=>v.mfeAtr>=1.5).length:0,hit2Atr:n?vals.filter(v=>v.mfeAtr>=2).length:0,hit3Atr:n?vals.filter(v=>v.mfeAtr>=3).length:0,hit4Atr:n?vals.filter(v=>v.mfeAtr>=4).length:0,medianMfeAtr:median("mfeAtr"),medianMaeAtr:median("maeAtr")}];
  }));
  return {rawCount:raw.length,raw:stats(raw),nonOverlapping:stats(nonOverlap),directions:Object.fromEntries(["BUY","SELL"].map(d=>[d,stats(nonOverlap.filter(x=>x.direction===d))])),extension:Object.fromEntries(["pass","fail"].map(k=>[k,stats(nonOverlap.filter(x=>x.ema20ExtensionPass===(k==="pass")))])),horizons:horizonSummary,events:nonOverlap};
}
async function fetchMarket(client,symbol,start,end){
  const first=Math.ceil(start/900)*900,last=Math.floor(end/900)*900-900,by=new Map();
  for(let s=first;s<=last;){
    const e=Math.min(s+(PAGE-1)*900,last), count=Math.floor((e-s)/900)+1;
    const r=await client.ask({ticks_history:symbol,style:"candles",granularity:900,count:count+2,start:s-900,end:String(e+900)});
    for(const z of r.candles||[]){const c={epoch:Number(z.epoch),open:Number(z.open),high:Number(z.high),low:Number(z.low),close:Number(z.close)};
      if(c.epoch>=s&&c.epoch<=e&&[c.epoch,c.open,c.high,c.low,c.close].every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close))by.set(c.epoch,c);}
    s=e+900; await sleep(200);
  }
  const candles=[...by.values()].sort((a,b)=>a.epoch-b.epoch), missing=[];
  for(let e=first;e<=last;e+=900)if(!by.has(e))missing.push(e);
  return {candles,coverage:{expected:Math.floor((last-first)/900)+1,received:candles.length,missing:missing.length,firstEpoch:first,lastEpoch:last,complete:missing.length===0},missingExamples:missing.slice(0,8)};
}
async function main(){
  const now=Math.floor(Date.now()/1000), end=Math.floor(now/900)*900, start=end-DAYS*86400;
  fs.mkdirSync(OUT,{recursive:true}); const client=await connect();
  const report={study:"R75 Definition-B Countertrend Expansion Transfer",strategyId:"R75_M15_COUNTERTREND_EXPANSION_V1",generatedAt:new Date(now*1000).toISOString(),days:DAYS,timeframe:"M15",rules:{precursorCandles:3,confirmation:"completed close beyond full precursor range",entry:"next M15 open",atrPeriod:14,macroThresholdAtr:4,horizonCandles:24,ema20ExtensionLabelOnly:1.25,execution:"none",outcomeNote:"MFE reaching an ATR threshold is an excursion statistic, not a win rate; no stop-loss or profit-taking rule is simulated."},markets:{},reference:{}};
  try{
    for(const market of [...MARKETS,REFERENCE_MARKET]){
      try{
        const data=await fetchMarket(client,market,start,end), analysis=data.coverage.complete?summarize(data.candles):null;
        const result={coverage:data.coverage,missingExamples:data.missingExamples,candleCount:data.candles.length,analysis,rawCandlesPath:market+".m15.json"};
        if(market===REFERENCE_MARKET) report.reference[market]=result; else report.markets[market]=result;
        fs.writeFileSync(path.join(OUT,market+".m15.json"),JSON.stringify({market,timeframe:"M15",coverage:data.coverage,candles:data.candles},null,2)+"\n");
      }catch(e){report.markets[market]={error:String(e.message||e)};}
    }
  }finally{client.close();}
  report.allMarketsComplete=MARKETS.every(m=>report.markets[m]?.coverage?.complete===true);
  report.referenceComplete=report.reference[REFERENCE_MARKET]?.coverage?.complete===true;
  fs.writeFileSync(path.join(OUT,"transfer-study-report.json"),JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify(report,null,2));
  if(!report.allMarketsComplete)process.exitCode=1;
}
if (require.main === module) main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports = { atr, summarize };

"use strict";
// Isolated 1HZ10V completed-M15-candle archive for direction-specific shadow research.
// No signal generation, Telegram delivery, broker routing, or execution.
const fs = require("node:fs");
const path = require("node:path");
const MARKET = "1HZ10V";
const GRANULARITY = 900;
const HISTORY_COUNT = 5000;
const MAX_CANDLES = 10000;
const ENDPOINT = "wss://api.derivws.com/trading/v1/options/ws/public";
const OUTPUT = path.join(__dirname, "..", "research", "one-market-forward", "candles.json");

function normalizeCandles(rows, nowEpoch) {
  const lastClosedEpoch = Math.floor(nowEpoch / GRANULARITY) * GRANULARITY - GRANULARITY;
  const byEpoch = new Map();
  for (const row of rows || []) {
    const candle = { epoch: Number(row.epoch), open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close) };
    if (![candle.epoch,candle.open,candle.high,candle.low,candle.close].every(Number.isFinite)) continue;
    if (candle.epoch % GRANULARITY !== 0 || candle.epoch > lastClosedEpoch) continue;
    if (candle.high < Math.max(candle.open,candle.close,candle.low) || candle.low > Math.min(candle.open,candle.close)) continue;
    byEpoch.set(candle.epoch,candle);
  }
  return [...byEpoch.values()].sort((a,b)=>a.epoch-b.epoch);
}
function mergeCandles(existing, incoming, maxCandles = MAX_CANDLES) {
  const byEpoch = new Map();
  for (const c of [...(existing || []), ...(incoming || [])]) byEpoch.set(Number(c.epoch), c);
  return [...byEpoch.values()].sort((a,b)=>a.epoch-b.epoch).slice(-maxCandles);
}
function summarize(candles) {
  let gaps = 0;
  for (let i=1;i<candles.length;i++) if (candles[i].epoch-candles[i-1].epoch !== GRANULARITY) gaps++;
  return { count:candles.length, firstEpoch:candles[0]?.epoch ?? null, lastEpoch:candles.at(-1)?.epoch ?? null, gaps };
}
function connect() {
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(ENDPOINT), pending=new Map(); let id=0;
    const timeout=setTimeout(()=>{try{ws.close();}catch{} reject(new Error("Deriv WebSocket connection timeout"));},20000);
    ws.addEventListener("open",()=>{
      clearTimeout(timeout);
      ws.addEventListener("message",event=>{
        let payload; try{payload=JSON.parse(String(event.data));}catch{return;}
        const waiter=pending.get(payload.req_id); if(!waiter)return;
        pending.delete(payload.req_id); clearTimeout(waiter.timer);
        if(payload.error)waiter.reject(new Error(payload.error.message||"Deriv API error")); else waiter.resolve(payload);
      });
      ws.addEventListener("close",()=>{
        for(const waiter of pending.values()){clearTimeout(waiter.timer);waiter.reject(new Error("Deriv WebSocket closed"));}
        pending.clear();
      });
      resolve({ask(payload){return new Promise((res,rej)=>{const req_id=++id;const timer=setTimeout(()=>{pending.delete(req_id);rej(new Error("Deriv candle request timeout"));},30000);pending.set(req_id,{resolve:res,reject:rej,timer});ws.send(JSON.stringify({...payload,req_id}));});},close(){try{ws.close();}catch{}}});
    });
    ws.addEventListener("error",()=>{clearTimeout(timeout);reject(new Error("Deriv WebSocket connection error"));},{once:true});
  });
}
async function main() {
  const nowEpoch=Math.floor(Date.now()/1000);
  const client=await connect(); let response;
  try { response=await client.ask({ticks_history:MARKET,adjust_start_time:1,count:HISTORY_COUNT,end:"latest",granularity:GRANULARITY,style:"candles"}); }
  finally { client.close(); }
  const incoming=normalizeCandles(response.candles,nowEpoch);
  if(incoming.length<100) throw new Error("Insufficient completed M15 candles returned for "+MARKET+": "+incoming.length);
  const dir=path.dirname(OUTPUT); fs.mkdirSync(dir,{recursive:true});
  const prior=fs.existsSync(OUTPUT)?JSON.parse(fs.readFileSync(OUTPUT,"utf8")):null;
  const merged=mergeCandles(prior?.candles,incoming);
  const now=new Date().toISOString();
  const archive={schema:1,market:MARKET,timeframe:"M15",granularity:GRANULARITY,source:"Deriv completed candles via public WebSocket",researchOnly:true,alertsEnabled:false,brokerExecutionAllowed:false,firstCollectedAt:prior?.firstCollectedAt||now,lastCollectedAt:now,candles:merged,coverage:summarize(merged)};
  fs.writeFileSync(OUTPUT,JSON.stringify(archive,null,2)+"\n");
  console.log(JSON.stringify({market:MARKET,received:incoming.length,archive:archive.coverage,lastCollectedAt:now,alertsEnabled:false,brokerExecutionAllowed:false},null,2));
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={normalizeCandles,mergeCandles,summarize};

"use strict";
// Historical-only replay of deterministic candidate families.
// Entry is next completed candle open; SL=1.5 ATR; TP=2R; horizon=96 M15 bars.
// Same-bar SL/TP ambiguity is conservatively scored as SL. Costs=0.05R per trade.
const {buildSignals,validate}=require("./six_market_price_action_detectors");
const STOP_ATR=1.5, TARGET_R=2, HORIZON=96, COST_R=0.05;
function resolve(signal,candles,partitionEnd=candles.length){
 const i=signal.index+1, entry=candles[i].open, risk=signal.atr*STOP_ATR;
 const buy=signal.side==="BUY", sl=buy?entry-risk:entry+risk, tp=buy?entry+risk*TARGET_R:entry-risk*TARGET_R;
 const end=Math.min(partitionEnd,i+HORIZON);
 for(let k=i;k<end;k++){
  const c=candles[k], stop=buy?c.low<=sl:c.high>=sl, target=buy?c.high>=tp:c.low<=tp;
  if(stop&&target)return {outcome:"AMBIGUOUS_SL_FIRST",grossR:-1,exitEpoch:c.epoch};
  if(stop)return {outcome:"SL",grossR:-1,exitEpoch:c.epoch};
  if(target)return {outcome:"TP2",grossR:TARGET_R,exitEpoch:c.epoch};
 }
 const last=candles[end-1];
 const signed=(buy?last.close-entry:entry-last.close)/risk;
 return {outcome:"TIMEOUT",grossR:signed,exitEpoch:last.epoch};
}
function stats(rows){
 const n=rows.length;
 const count=outcome=>rows.filter(x=>x.outcome===outcome).length;
 const tp2Wins=count("TP2"), slLosses=count("SL"), ambiguousStopFirst=count("AMBIGUOUS_SL_FIRST");
 const timeouts=count("TIMEOUT");
 const profitableTimeouts=rows.filter(x=>x.outcome==="TIMEOUT"&&x.netR>0).length;
 const unprofitableTimeouts=rows.filter(x=>x.outcome==="TIMEOUT"&&x.netR<=0).length;
 const profitableTrades=rows.filter(x=>x.netR>0).length;
 const net=rows.reduce((s,x)=>s+x.netR,0);
 let eq=0,peak=0,dd=0;for(const x of rows){eq+=x.netR;peak=Math.max(peak,eq);dd=Math.max(dd,peak-eq);}
 return {trades:n,tp2Wins,slLosses,ambiguousStopFirst,timeouts,profitableTimeouts,unprofitableTimeouts,
  profitableTrades,unprofitableTrades:n-profitableTrades,
  tp2HitRatePct:n?+(tp2Wins/n*100).toFixed(2):null,
  profitableTradeRatePct:n?+(profitableTrades/n*100).toFixed(2):null,
  netR:+net.toFixed(3),expectancyR:n?+(net/n).toFixed(4):null,maxDrawdownR:+dd.toFixed(3)};
}
function replay(candles,{marketId="unknown",trainPct=.6,validationPct=.2}={}){
 validate(candles);
 const segments=[];let seg=[],offset=0;
 for(let i=0;i<candles.length;i++){
  if(seg.length&&candles[i].epoch!==seg.at(-1).epoch+900){segments.push({candles:seg,offset});offset=i;seg=[];}
  seg.push(candles[i]);
 }
 if(seg.length)segments.push({candles:seg,offset});
 const cut1=Math.floor(candles.length*trainPct),cut2=Math.floor(candles.length*(trainPct+validationPct));
 const grouped=new Map();
 for(const part of segments){
  if(part.candles.length<80)continue;
  const local=part.candles,signals=buildSignals(local);
  const localCut1=Math.max(0,Math.min(local.length,cut1-part.offset));
  const localCut2=Math.max(localCut1,Math.min(local.length,cut2-part.offset));
  for(const family of new Set(signals.map(s=>s.family)))for(const side of ["BUY","SELL"]){
   const key=family+"|"+side;
   if(!grouped.has(key))grouped.set(key,{family,side,train:[],validation:[],holdout:[]});
   const bucket=grouped.get(key),candidates=signals.filter(s=>s.family===family&&s.side===side).sort((a,b)=>a.index-b.index);
   const busy={train:-1,validation:-1,holdout:-1};
   for(const s of candidates){
    const split=s.index<localCut1?"train":s.index<localCut2?"validation":"holdout";
    const entryIndex=s.index+1,boundary=split==="train"?localCut1:split==="validation"?localCut2:local.length;
    if(entryIndex<=busy[split]||entryIndex>=boundary)continue;
    const resolved=resolve(s,local,boundary);
    const exitIndex=local.findIndex((x,k)=>k>=entryIndex&&x.epoch===resolved.exitEpoch);
    busy[split]=Math.max(entryIndex,exitIndex);
    bucket[split].push({marketId,family,side,signalEpoch:s.epoch,entryEpoch:local[entryIndex].epoch,...resolved,netR:resolved.grossR-COST_R});
   }
  }
 }
 const results=[...grouped.values()].map(g=>({marketId,family:g.family,side:g.side,
  train:stats(g.train),validation:stats(g.validation),holdout:stats(g.holdout),
  qualification:{trainMin50:g.train.length>=50,validationMin50:g.validation.length>=50,holdoutMin50:g.holdout.length>=50,
   validationPass:g.validation.length>=50&&stats(g.validation).profitableTradeRatePct>=50&&stats(g.validation).expectancyR>0,
   holdoutPass:g.holdout.length>=50&&stats(g.holdout).profitableTradeRatePct>=50&&stats(g.holdout).expectancyR>0}}));
 return {marketId,timeframe:"M15",historicalOnly:true,forwardTesting:false,telegram:false,productionMutation:false,
  assumptions:{entry:"next candle open",stopLoss:"1.5 ATR",target:"2R",horizonCandles:HORIZON,costPerTradeR:COST_R,
   ambiguousBars:"conservative stop-first",timeout:"mark-to-market at horizon close",splits:"chronological 60/20/20; trades cannot cross split or data-gap boundaries"},
  candleCount:candles.length,continuousSegments:segments.length,signalCount:results.reduce((n,r)=>n+r.train.trades+r.validation.trades+r.holdout.trades,0),results};
}
module.exports={replay,stats,resolve};

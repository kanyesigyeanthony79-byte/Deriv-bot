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
 const n=rows.length,w=rows.filter(x=>x.outcome==="TP2").length;
 const net=rows.reduce((s,x)=>s+x.netR,0), wins=rows.filter(x=>x.outcome==="TP2").length;
 let eq=0,peak=0,dd=0;for(const x of rows){eq+=x.netR;peak=Math.max(peak,eq);dd=Math.max(dd,peak-eq);}
 return {trades:n,wins,losses:n-w,winRatePct:n?+(w/n*100).toFixed(2):null,
  netR:+net.toFixed(3),expectancyR:n?+(net/n).toFixed(4):null,maxDrawdownR:+dd.toFixed(3)};
}
function replay(candles,{marketId="unknown",trainPct=.6,validationPct=.2}={}){
 validate(candles);
 const signals=buildSignals(candles), families=[...new Set(signals.map(s=>s.family))], results=[];
 const cut1=Math.floor(candles.length*trainPct),cut2=Math.floor(candles.length*(trainPct+validationPct));
 for(const family of families)for(const side of ["BUY","SELL"]){
  const candidates=signals.filter(s=>s.family===family&&s.side===side).sort((a,b)=>a.index-b.index);
  const rowsBySplit={train:[],validation:[],holdout:[]};
  const splitFor=i=>i<cut1?"train":i<cut2?"validation":"holdout";
  const bounds={train:cut1,validation:cut2,holdout:candles.length};
  const busy={train:-1,validation:-1,holdout:-1};
  for(const s of candidates){
   const entryIndex=s.index+1,split=splitFor(s.index);
   if(entryIndex<=busy[split]||entryIndex>=bounds[split])continue;
   const resolved=resolve(s,candles,bounds[split]);
   const exitIndex=candles.findIndex((x,k)=>k>=entryIndex&&x.epoch===resolved.exitEpoch);
   busy[split]=Math.max(entryIndex,exitIndex);
   rowsBySplit[split].push({marketId,family,side,signalEpoch:s.epoch,entryEpoch:candles[entryIndex].epoch,...resolved,netR:resolved.grossR-COST_R});
  }
  const train=rowsBySplit.train,validation=rowsBySplit.validation,holdout=rowsBySplit.holdout;
  results.push({marketId,family,side,train:stats(train),validation:stats(validation),holdout:stats(holdout),
    qualification:{trainMin50:train.length>=50,validationMin50:validation.length>=50,holdoutMin50:holdout.length>=50,
      validationPass:validation.length>=50&&stats(validation).winRatePct>=50&&stats(validation).expectancyR>0,
      holdoutPass:holdout.length>=50&&stats(holdout).winRatePct>=50&&stats(holdout).expectancyR>0}});
 }
 return {marketId,timeframe:"M15",historicalOnly:true,forwardTesting:false,telegram:false,productionMutation:false,
  assumptions:{entry:"next candle open",stopLoss:"1.5 ATR",target:"2R",horizonCandles:HORIZON,costPerTradeR:COST_R,
   ambiguousBars:"conservative stop-first",timeout:"mark-to-market at horizon close",splits:"chronological 60/20/20"},
  candleCount:candles.length,signalCount:signals.length,results};
}
module.exports={replay,stats,resolve};

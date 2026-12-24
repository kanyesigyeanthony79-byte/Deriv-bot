"use strict";
// Second-stage, historical-only parameter/filter research.
// Candidate family is fixed from validation evidence; holdout is evaluated once
// for the single configuration selected on validation. No production integration.
const fs=require("node:fs");
const path=require("node:path");
const {buildSignals,validate}=require("./six_market_price_action_detectors");
const MARKETS={
 R_10:{family:"discount_sweep_confluence",side:"BUY"},
 R_25:{family:"bos_close_break",side:"BUY"},
 R_50:{family:"bearish_fvg_displacement",side:"SELL"},
 R_75:{family:"wyckoff_spring_proxy",side:"BUY"},
 JD100:{family:"bearish_breaker_failure",side:"SELL"},
 JD50:{family:"rolling_range_breakout",side:"SELL"}
};
const COST_R=.05;
const FILTERS=["none","ema_trend","displacement","trend_displacement","atr_regime","trend_atr"];
const STOPS=[1.25,1.5,1.75], TARGETS=[1,1.5,2], HORIZONS=[32,64,96];
function ema(values,n){const k=2/(n+1),out=[];for(let i=0;i<values.length;i++)out[i]=i?values[i]*k+out[i-1]*(1-k):values[i];return out;}
function median(a){if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;}
function features(c){
 const e20=ema(c.map(x=>x.close),20),e50=ema(c.map(x=>x.close),50);
 const atr=c.map((x,i)=>{if(i<13)return null;let sum=0;for(let k=i-13;k<=i;k++){const p=k?c[k-1].close:c[k].open;sum+=Math.max(c[k].high-c[k].low,Math.abs(c[k].high-p),Math.abs(c[k].low-p));}return sum/14;});
 const atrMedian=c.map((_,i)=>i<113?null:median(atr.slice(i-100,i).filter(Number.isFinite)));
 return c.map((x,i)=>({e20:e20[i],e50:e50[i],e50Slope:i>=8?e50[i]-e50[i-8]:null,atr:atr[i],atrMedian:atrMedian[i],body:x.close-x.open}));
}
function passes(filter,s,c,f){
 const i=s.index,v=f[i],buy=s.side==="BUY",dir=buy?1:-1;
 const trend=buy?(v.e20>v.e50&&v.e50Slope>0):(v.e20<v.e50&&v.e50Slope<0);
 const displacement=dir*v.body>=.5*v.atr;
 const ratio=v.atrMedian? v.atr/v.atrMedian:null;
 const regime=ratio!==null&&ratio>=.9&&ratio<=1.8;
 if(filter==="none")return true;
 if(filter==="ema_trend")return trend;
 if(filter==="displacement")return displacement;
 if(filter==="trend_displacement")return trend&&displacement;
 if(filter==="atr_regime")return regime;
 if(filter==="trend_atr")return trend&&regime;
 return false;
}
function resolve(c,s,stopAtr,targetR,horizon,end){
 const i=s.index+1,entry=c[i].open,risk=s.atr*stopAtr,buy=s.side==="BUY";
 const sl=buy?entry-risk:entry+risk,tp=buy?entry+risk*targetR:entry-risk*targetR;
 const last=Math.min(end,i+horizon);
 for(let k=i;k<last;k++){
  const x=c[k],stop=buy?x.low<=sl:x.high>=sl,target=buy?x.high>=tp:x.low<=tp;
  if(stop&&target)return {outcome:"AMBIGUOUS_SL_FIRST",grossR:-1,exitIndex:k};
  if(stop)return {outcome:"SL",grossR:-1,exitIndex:k};
  if(target)return {outcome:"TP",grossR:targetR,exitIndex:k};
 }
 const k=last-1,x=c[k],gross=(buy?x.close-entry:entry-x.close)/risk;
 return {outcome:"TIMEOUT",grossR:gross,exitIndex:k};
}
function stats(rows){
 const n=rows.length,net=rows.reduce((a,x)=>a+x.netR,0),prof=rows.filter(x=>x.netR>0).length;
 let eq=0,peak=0,dd=0;for(const x of rows){eq+=x.netR;peak=Math.max(peak,eq);dd=Math.max(dd,peak-eq);}
 return {trades:n,profitableTrades:prof,unprofitableTrades:n-prof,profitableTradeRatePct:n?+(prof/n*100).toFixed(2):null,
  tpWins:rows.filter(x=>x.outcome==="TP").length,stopLosses:rows.filter(x=>x.outcome==="SL"||x.outcome==="AMBIGUOUS_SL_FIRST").length,
  timeouts:rows.filter(x=>x.outcome==="TIMEOUT").length,netR:+net.toFixed(3),expectancyR:n?+(net/n).toFixed(4):null,maxDrawdownR:+dd.toFixed(3)};
}
function evaluateConfig(c,signals,feat,cfg){
 const n=c.length,cut1=Math.floor(n*.6),cut2=Math.floor(n*.8);
 const buckets={train:[],validation:[],holdout:[]},busy={train:-1,validation:-1,holdout:-1};
 for(const s of signals){
  const split=s.index<cut1?"train":s.index<cut2?"validation":"holdout";
  const boundary=split==="train"?cut1:split==="validation"?cut2:n,entry=s.index+1;
  if(entry>=boundary||entry<=busy[split]||!passes(cfg.filter,s,c,feat))continue;
  const outcome=resolve(c,s,cfg.stopAtr,cfg.targetR,cfg.horizon,boundary);
  busy[split]=outcome.exitIndex;
  buckets[split].push({...outcome,netR:outcome.grossR-COST_R});
 }
 return Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,stats(v)]));
}
function main(){
 const root=process.env.ARTIFACT_DIR||"artifacts",report={generatedAt:new Date().toISOString(),mode:"six_market_historical_filter_parameter_research",
  historicalOnly:true,forwardTesting:false,telegram:false,productionMutation:false,selectionRule:"select one configuration per market by validation expectancy, subject to >=15 validation trades and positive expectancy; inspect holdout once only after selection",
  costsR:COST_R,markets:{}};
 for(const [id,spec] of Object.entries(MARKETS)){
  const file=path.join(root,"candles",id+"_M15.json");
  if(!fs.existsSync(file)){report.markets[id]={status:"dataset_missing"};continue;}
  try{
   const c=JSON.parse(fs.readFileSync(file,"utf8"));validate(c);
   const all=buildSignals(c).filter(s=>s.family===spec.family&&s.side===spec.side);
   const feat=features(c),grid=[];
   for(const filter of FILTERS)for(const stopAtr of STOPS)for(const targetR of TARGETS)for(const horizon of HORIZONS){
    const cfg={filter,stopAtr,targetR,horizon},m=evaluateConfig(c,all,feat,cfg);
    grid.push({config:cfg,...m});
   }
   const eligible=grid.filter(x=>x.validation.trades>=15&&x.validation.profitableTradeRatePct>=50&&x.validation.expectancyR>0);
   eligible.sort((a,b)=>b.validation.expectancyR-a.validation.expectancyR||b.validation.profitableTradeRatePct-a.validation.profitableTradeRatePct);
   const selected=eligible[0]||grid.filter(x=>x.validation.trades>=10).sort((a,b)=>(b.validation.expectancyR??-Infinity)-(a.validation.expectancyR??-Infinity))[0]||null;
   const baseline=grid.find(x=>x.config.filter==="none"&&x.config.stopAtr===1.5&&x.config.targetR===2&&x.config.horizon===96);
   report.markets[id]={status:"researched",candidate:spec,candleCount:c.length,signalsForCandidate:all.length,
    baseline:baseline?{config:baseline.config,train:baseline.train,validation:baseline.validation,holdout:baseline.holdout}:null,
    configurationsTested:grid.length,eligibleValidationConfigurations:eligible.length,
    selected:selected?{config:selected.config,train:selected.train,validation:selected.validation,holdout:selected.holdout,
      validationGatePass:eligible.includes(selected),selectionBasis:"validation only; holdout not used for ranking"}:null,
    topValidation:grid.filter(x=>x.validation.trades>=15).sort((a,b)=>(b.validation.expectancyR??-Infinity)-(a.validation.expectancyR??-Infinity)).slice(0,5)
     .map(x=>({config:x.config,validation:x.validation}))};
  }catch(e){report.markets[id]={status:"research_error",error:e.message};}
 }
 const out=path.join(root,"six_market_smc_ict_filter_research.json");fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({event:"six_market_filter_research_complete",output:out,markets:Object.fromEntries(Object.entries(report.markets).map(([k,v])=>[k,{status:v.status,signals:v.signalsForCandidate??0,selected:v.selected?.config??null,validation:v.selected?.validation??null,holdout:v.selected?.holdout??null}]))},null,2));
}
if(require.main===module)main();
module.exports={features,passes,resolve,stats,evaluateConfig,MARKETS};

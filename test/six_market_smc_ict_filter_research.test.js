"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {features,passes,resolve,stats}=require("../six_market_smc_ict_filter_research");
function candles(n=180){
 const out=[];let p=100;
 for(let i=0;i<n;i++){const o=p,close=p+.3,high=close+.1,low=o-.1;out.push({epoch:i*900,open:o,high,low,close});p=close;}
 return out;
}
test("EMA trend filter follows direction without future candles",()=>{
 const c=candles(),f=features(c);
 const buy={index:150,side:"BUY"},sell={index:150,side:"SELL"};
 assert.equal(passes("ema_trend",buy,c,f),true);
 assert.equal(passes("ema_trend",sell,c,f),false);
});
test("none filter preserves every candidate and displacement requires directional body",()=>{
 const c=candles(),f=features(c),s={index:150,side:"BUY"};
 assert.equal(passes("none",s,c,f),true);
 assert.equal(passes("displacement",s,c,f),false);
});
test("parameter resolver records target at configured R",()=>{
 const c=[
  {epoch:0,open:100,high:101,low:99,close:100},
  {epoch:900,open:100,high:101,low:99,close:100},
  {epoch:1800,open:100,high:111,low:99,close:110}
 ];
 const s={index:0,side:"BUY",atr:5};
 const r=resolve(c,s,2,1,10,c.length);
 assert.equal(r.outcome,"TP");
 assert.equal(r.grossR,1);
});
test("statistics report net expectancy and profitable trade rate",()=>{
 const s=stats([{outcome:"TP",netR:.95},{outcome:"SL",netR:-1.05}]);
 assert.equal(s.profitableTradeRatePct,50);
 assert.equal(s.expectancyR,-.05);
});

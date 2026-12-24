"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {replay}=require("./six_market_smc_ict_replay");
const root=process.env.ARTIFACT_DIR||"artifacts";
const markets=["R_10","R_25","R_50","R_75","JD100","JD50"];
const report={generatedAt:new Date().toISOString(),mode:"six_market_historical_smc_ict_price_action_replay",
 historicalOnly:true,forwardTesting:false,telegram:false,productionMutation:false,markets:{}};
for(const id of markets){
 const file=path.join(root,"candles",id+"_M15.json");
 if(!fs.existsSync(file)){report.markets[id]={status:"dataset_missing"};continue;}
 try{
  const candles=JSON.parse(fs.readFileSync(file,"utf8"));
  const result=replay(candles,{marketId:id});
  report.markets[id]={status:"replayed",...result};
 }catch(e){report.markets[id]={status:"replay_error",error:e.message};}
}
const out=path.join(root,"six_market_smc_ict_strategy_results.json");
fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({event:"six_market_strategy_replay_complete",output:out,
 markets:Object.fromEntries(Object.entries(report.markets).map(([k,v])=>[k,{status:v.status,candles:v.candleCount??0,segments:v.continuousSegments??0,families:v.results?.length??0}]))},null,2));

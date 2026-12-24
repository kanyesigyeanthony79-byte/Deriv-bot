function isVolatility10Alert(data = {}) {
  const marketId = String(data.marketId || "").trim().toUpperCase();
  const labels = [data.marketId, data.market, data.instrument]
    .map(value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""));
  // Match exact Volatility 10 identifiers only; substring matching misclassifies Volatility 100.
  return ["R_10", "R10"].includes(marketId) ||
    labels.some(label => ["r10", "volatility10", "volatility10index", "volatility10indexm1"].includes(label));
}

const ACTIVE_PAIR_DIRECTION_BLOCKS = new Set([
  "BOOM100 / SELL",
  "R_75 / SELL",
  "frxXAUUSD / BUY",
  "R_50 / BUY",
  "RB100 / BUY"
]);

const WEAK_PAIR_EXTENSION_COHORTS = new Set([
  "BOOM500 / BUY", "R_50 / SELL", "BOOM100 / BUY", "R_75 / BUY",
  "R_10 / BUY", "R_25 / BUY", "R_10 / SELL", "RB200 / SELL",
  "CRASH100 / BUY", "JD25 / BUY", "BOOM500 / SELL", "R_25 / SELL",
  "JD100 / SELL", "CRASH500 / BUY", "CRASH500 / SELL", "JD100 / BUY",
  "JD25 / SELL"
]);

function activePairDirectionBlock(data = {}) {
  if (data.event && data.event !== "new_signal") return false;
  const key = `${String(data.marketId || "").trim()} / ${String(data.direction || "").trim().toUpperCase()}`;
  return ACTIVE_PAIR_DIRECTION_BLOCKS.has(key);
}

function weakPairExtensionBlock(data = {}) {
  if (data.event && data.event !== "new_signal") return false;
  const key = `${String(data.marketId || "").trim()} / ${String(data.direction || "").trim().toUpperCase()}`;
  const extensionAtr = Number(data.extensionAtr);
  return WEAK_PAIR_EXTENSION_COHORTS.has(key) && Number.isFinite(extensionAtr) && extensionAtr > 1.25;
}

function shouldDeliverTelegramAlert(data = {}, env = {}) {
  if (data.event === "daily_summary") return true;
  if (isVolatility10Alert(data)) {
    if (env.R10_LEGACY_ROLLBACK_ENABLED === "true") return env.R10_PAPER_ROUTE_ENABLED === "true" && env.R10_EMERGENCY_KILL_SWITCH === "false";
    return env.R10_PAPER_ROUTE_ENABLED === "true" &&
      env.R10_EMERGENCY_KILL_SWITCH === "false" &&
      data.providerId === "volatility10_transition_lowvol_1r_forward_v1" &&
      data.strategyVersion === "volatility10_transition_lowvol_1r_forward_v1" &&
      data.timeframe === "M5" && data.forwardTest === true &&
      data.event === "new_signal" && data.status === "PAPER" && data.paper === true &&
      data.live === false && data.brokerExecutionAllowed === false && data.historicalCatchup !== true;
  }
  // R_75 is reserved exclusively for the dedicated M15 countertrend forward-test route.
  if (data.event === "new_signal" && String(data.marketId || "").trim().toUpperCase() === "R_75") return false;
  if (activePairDirectionBlock(data)) return false;
  if (weakPairExtensionBlock(data)) return false;
  const marketId = String(data.marketId || "").trim().toUpperCase();
  const market = String(data.market || "");
  const isR50 = marketId === "R_50" || /\bvolatility\s*50(?:\s+index)?\b/i.test(market);
  if (!isR50) return true;
  return data.source === "LEGACY_15M" && data.priorityTier === "RESEARCH_PRIORITY";
}

const MT5_ALLOWED_MARKETS=new Set(["R_25","R_50","R_75","JD100","CRASH500","BOOM500"]);
const MT5_MAX_AGE={SCALP:600,SHORT_TERM:1800,POSITION:14400};
function validateMt5Signal(d){
 if(!d||d.event!=="new_signal")return "Only new_signal events can be queued";
 if(!d.signalId||!/^[A-Za-z0-9._:-]{1,120}$/.test(String(d.signalId)))return "Invalid signalId";
 if(!MT5_ALLOWED_MARKETS.has(String(d.marketId||"")))return "Market is not on the synthetic allow-list";
 const marketId=String(d.marketId||"").trim().toUpperCase();
 if(marketId==="R_75")return "R_75 is reserved for the isolated M15 countertrend research route; MT5 execution is disabled";
 if(marketId==="R_50"&&!(d.source==="LEGACY_15M"&&d.priorityTier==="RESEARCH_PRIORITY"))return "R_50 is restricted to LEGACY_15M RESEARCH_PRIORITY signals";
 if(String(d.market||"").toLowerCase().includes("gold"))return "Gold is excluded";
 const dir=String(d.direction||"").toUpperCase();if(dir!=="BUY"&&dir!=="SELL")return "Invalid direction";
 for(const x of ["entry","livePrice","stopLoss","tp1","tp2"])if(!Number.isFinite(Number(d[x])))return "Invalid numeric field: "+x;
 const e=Number(d.entry),sl=Number(d.stopLoss),a=Number(d.tp1),b=Number(d.tp2);
 if(e<=0||sl<=0||a<=0||b<=0)return "Prices must be positive";
 if(dir==="BUY"&&!(sl<e&&a>e&&b>=a))return "BUY levels are inconsistent";
 if(dir==="SELL"&&!(sl>e&&a<e&&b<=a))return "SELL levels are inconsistent";
 const quality=String(d.quality||"").toUpperCase();if(!["STRONG","VALID"].includes(quality))return "Signal quality is not actionable";
 if(d.priceValidation!=="PASS")return "Signal price validation did not pass";
 const dev=Number(d.entryDeviationR);if(!Number.isFinite(dev)||dev>0.2)return "Entry deviation exceeds limit";
 const cat=String(d.category||"").toUpperCase();if(!Object.prototype.hasOwnProperty.call(MT5_MAX_AGE,cat))return "Unsupported signal category";
 const age=Number(d.signalAgeSeconds);if(!Number.isFinite(age)||age<0||age>MT5_MAX_AGE[cat])return "Signal is stale";
 return null;
}

function validateMt5TradeEvent(d){
 if(!d||!["basket_opened","position_closed"].includes(String(d.event||"")))return "Invalid MT5 trade event";
 if(!d.signalId||!/^[A-Za-z0-9._:-]{1,120}$/.test(String(d.signalId)))return "Invalid signalId";
 if(!/^[A-Za-z0-9._-]{1,80}$/.test(String(d.clientId||"")))return "Invalid clientId";
 if(!MT5_ALLOWED_MARKETS.has(String(d.marketId||"")))return "Market is not on the synthetic allow-list";
 if(!["BUY","SELL"].includes(String(d.direction||"")))return "Invalid direction";
 for(const field of ["entryPrice","stopLoss","tp1","tp2"])
  if(!Number.isFinite(Number(d[field]))||Number(d[field])<=0)return "Invalid price field: "+field;
 if(String(d.accountCurrency||"")!=="USD")return "Only USD demo trade reports are accepted";
 if(String(d.accountMode||"")!=="DEMO")return "Only demo-account trade reports are accepted";
 if(d.event==="basket_opened"){
  if(!Array.isArray(d.positions)||d.positions.length!==3)return "A basket must report exactly three positions";
  const ids=new Set();let tp1Count=0,tp2Count=0;
  for(const p of d.positions){
   if(!/^\d{1,24}$/.test(String(p.positionId||"")))return "Invalid opened positionId";
   if(ids.has(String(p.positionId)))return "Duplicate opened positionId";
   ids.add(String(p.positionId));
   if(p.targetLeg==="TP1")tp1Count++;else if(p.targetLeg==="TP2")tp2Count++;else return "Invalid opened targetLeg";
   if(!Number.isFinite(Number(p.entryPrice))||Number(p.entryPrice)<=0||
      !Number.isFinite(Number(p.volume))||Number(p.volume)<=0)return "Invalid opened position price or volume";
  }
  if(tp1Count!==2||tp2Count!==1)return "A basket must contain two TP1 positions and one TP2 position";
  return null;
 }
 if(!/^\d{1,24}$/.test(String(d.dealTicket||"")))return "Invalid dealTicket";
 if(!/^\d{1,24}$/.test(String(d.positionId||"")))return "Invalid positionId";
 if(!["TP1","TP2"].includes(String(d.targetLeg||"")))return "Invalid targetLeg";
 if(!["TP","SL","MANUAL","OTHER"].includes(String(d.closeReason||"")))return "Invalid closeReason";
 for(const field of ["closePrice","volume","realizedProfit","closeTime"])
  if(!Number.isFinite(Number(d[field])))return "Invalid numeric field: "+field;
 if(Number(d.closePrice)<=0||Number(d.volume)<=0||Number(d.closeTime)<=0)return "Close price, volume and close time must be positive";
 return null;
}
function summarizeTradeRecord(rec){
 const closedPositions=Object.values(rec.positions||{});
 const openedPositions=Object.values(rec.openPositions||{});
 const tp1Wins=closedPositions.filter(p=>p.targetLeg==="TP1"&&p.closeReason==="TP").length;
 const tp2Wins=closedPositions.filter(p=>p.targetLeg==="TP2"&&p.closeReason==="TP").length;
 const closed=closedPositions.length,expected=3,tp1Complete=tp1Wins>=2,allClosed=closed>=expected;
 const anyStop=closedPositions.some(p=>p.closeReason==="SL");
 let terminalOutcome=null,status="OPEN";
 if(allClosed){
  if(tp1Complete&&tp2Wins>=1){terminalOutcome="TP2_HIT";status="CLOSED_TP2";}
  else if(anyStop){terminalOutcome=tp1Complete?"SL_AFTER_TP1":"SL_HIT";status=terminalOutcome;}
  else {terminalOutcome="CLOSED_OTHER";status="CLOSED_OTHER";}
 }else if(tp1Complete)status="TP1_HIT_RUNNER_OPEN";
 else if(closed>0)status="PARTIALLY_CLOSED";
 else if(openedPositions.length>0)status="OPEN";
 const realizedProfit=closedPositions.reduce((sum,p)=>sum+Number(p.realizedProfit||0),0);
 const byPosition=new Map();
 for(const p of openedPositions)byPosition.set(String(p.positionId),{...p,status:"OPEN",realizedProfit:0});
 for(const p of closedPositions){
  const prior=byPosition.get(String(p.positionId))||{};
  const legStatus=p.closeReason==="TP"?(p.targetLeg==="TP1"?"TP1_HIT":"TP2_HIT"):
   p.closeReason==="SL"?"SL_HIT":p.closeReason==="MANUAL"?"CLOSED_MANUALLY":"CLOSED_OTHER";
  byPosition.set(String(p.positionId),{...prior,...p,status:legStatus});
 }
 const positionRows=[...byPosition.values()].sort((a,b)=>
  (a.targetLeg==="TP1"?0:1)-(b.targetLeg==="TP1"?0:1)||String(a.positionId).localeCompare(String(b.positionId)));
 return {signalId:rec.signalId,clientId:rec.clientId,marketId:rec.marketId,market:rec.market,category:rec.category,
  direction:rec.direction,entryPrice:rec.entryPrice,stopLoss:rec.stopLoss,tp1:rec.tp1,tp2:rec.tp2,
  expectedEntries:expected,closedEntries:closed,openEntries:Math.max(0,expected-closed),
  tp1ClosedEntries:tp1Wins,tp2ClosedEntries:tp2Wins,tp1Complete,allClosed,status,terminalOutcome,
  realizedProfit:Number(realizedProfit.toFixed(2)),currency:"USD",positions:positionRows,
  updatedAt:rec.updatedAt||null};
}
function tradeNotificationText(notification){
 const s=notification.snapshot||{},id=notification.id;
 const titles={TP1_HIT:"🎯 MT5 DEMO · TP1 CONFIRMED",TP2_HIT:"🏁 MT5 DEMO · TP2 CONFIRMED",
  SL_HIT:"🛑 MT5 DEMO · STOP LOSS CLOSED",SL_AFTER_TP1:"⚠️ MT5 DEMO · STOP LOSS AFTER TP1",
  CLOSED_OTHER:"ℹ️ MT5 DEMO · BASKET CLOSED"};
 const lines=[titles[id]||"MT5 DEMO · TRADE UPDATE","━━━━━━━━━━━━━━━━",
  "Market: "+String(s.market||s.marketId||"—"),"Strategy: "+String(s.category||"—"),
  "Direction: "+String(s.direction||"—"),"Entries closed: "+String(s.closedEntries||0)+"/3",
  "Entries remaining: "+String(s.openEntries||0),"TP1 entries confirmed: "+String(s.tp1ClosedEntries||0)+"/2",
  "Realized net P/L: $"+Number(s.realizedProfit||0).toFixed(2),
  "Signal: "+String(s.signalId||"").slice(0,60)];
 if(id==="TP1_HIT")lines.push("The two TP1 positions are confirmed closed. The TP2 runner remains open.");
 else lines.push("All three positions are confirmed closed. This result is based on MT5 deal history.");
 return lines.join("\n");
}
async function deliverPendingTradeNotifications(queue,notifications,env){
 const result={sent:0,pending:0,failed:0};
 for(const notification of notifications||[]){
  if(notification.status!=="pending")continue;
  if(!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_CHAT_ID){result.pending++;continue;}
  try{
   const telegramResponse=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:tradeNotificationText(notification)})});
   const telegramResult=await telegramResponse.json();
   if(!telegramResponse.ok||!telegramResult.ok)throw new Error("Telegram delivery failed");
   const ack=await queue.fetch("https://queue/trade-notification-ack",{method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({signalId:notification.signalId,notificationId:notification.id})});
   if(!ack.ok)throw new Error("Notification acknowledgement failed");
   result.sent++;
  }catch(error){result.failed++;result.pending++;break;}
 }
 return result;
}
export class ExecutionQueue{
 constructor(ctx,env){this.ctx=ctx;}
 async fetch(request){
  const u=new URL(request.url);
  if(request.method==="POST"&&u.pathname==="/r10-delivery-reserve"){
   const b=await request.json(),id=String(b.signalId||"");
   if(!/^[A-Za-z0-9._:-]{1,120}$/.test(id))return Response.json({success:false,error:"invalid_signal_id"},{status:400});
   const now=Math.floor(Date.now()/1000);
   const result=await this.ctx.storage.transaction(async t=>{
    const key="r10-delivery:"+id,rec=await t.get(key);
    if(rec&&rec.status==="sent")return {success:true,duplicate:true,inFlight:false};
    if(rec&&rec.status==="pending"&&rec.leaseUntil>now)return {success:true,duplicate:false,inFlight:true};
    await t.put(key,{status:"pending",reservedAt:now,leaseUntil:now+90});
    return {success:true,duplicate:false,inFlight:false};
   });
   return Response.json(result);
  }
  if(request.method==="POST"&&u.pathname==="/r10-delivery-ack"){
   const b=await request.json(),id=String(b.signalId||"");
   const result=await this.ctx.storage.transaction(async t=>{
    const key="r10-delivery:"+id,rec=await t.get(key);if(!rec)return {success:false};
    rec.status="sent";rec.sentAt=Math.floor(Date.now()/1000);rec.leaseUntil=0;await t.put(key,rec);return {success:true};
   });
   return Response.json(result,{status:result.success?200:404});
  }
  if(request.method==="POST"&&u.pathname==="/r10-delivery-release"){
   const b=await request.json(),id=String(b.signalId||"");
   const result=await this.ctx.storage.transaction(async t=>{
    const key="r10-delivery:"+id,rec=await t.get(key);if(!rec||rec.status==="sent")return {success:false};
    await t.delete(key);return {success:true,retryable:true};
   });
   return Response.json(result,{status:result.success?200:404});
  }
  if(request.method==="POST"&&u.pathname==="/enqueue"){
   const payload=await request.json();
   if(isVolatility10Alert(payload))return Response.json({success:false,error:"R_10 is forward-test-only and cannot enter the broker execution queue"},{status:403});
   const id=String(payload.signalId),now=Math.floor(Date.now()/1000);
   const r=await this.ctx.storage.transaction(async t=>{
    const k="signal:"+id,old=await t.get(k);if(old)return {queued:old.status==="pending",duplicate:true,status:old.status};
    await t.put(k,{payload,queuedAt:now,status:"pending",leaseClient:"",leaseUntil:0,ackAt:0,result:null});
    const ids=(await t.get("queue_ids"))||[];ids.push(id);await t.put("queue_ids",ids);return {queued:true,duplicate:false,status:"pending"};
   });return Response.json({success:true,...r});
  }
  if(request.method==="GET"&&u.pathname==="/next"){
   const client=String(u.searchParams.get("clientId")||"");if(!/^[A-Za-z0-9._-]{1,80}$/.test(client))return Response.json({error:"Invalid clientId"},{status:400});
   const now=Math.floor(Date.now()/1000);
   const r=await this.ctx.storage.transaction(async t=>{
    const ids=(await t.get("queue_ids"))||[];
    for(const id of ids){const k="signal:"+id,rec=await t.get(k);if(!rec||rec.status!=="pending")continue;
     if(isVolatility10Alert(rec.payload)){rec.status="rejected";rec.ackAt=now;rec.result="volatility10_paper_only";await t.put(k,rec);continue;}
     const max=MT5_MAX_AGE[String(rec.payload.category||"").toUpperCase()]||0,age=Number(rec.payload.signalAgeSeconds||0)+Math.max(0,now-rec.queuedAt);
     if(!max||age>max){rec.status="expired";rec.ackAt=now;rec.result="expired_before_execution";await t.put(k,rec);continue;}
     if(rec.leaseUntil>now&&rec.leaseClient!==client)return {signal:null,reason:"leased_to_another_client"};
     rec.leaseClient=client;rec.leaseUntil=now+30;await t.put(k,rec);return {signal:rec.payload,queuedAt:rec.queuedAt,signalAgeSeconds:age,leaseUntil:rec.leaseUntil};
    }return {signal:null,reason:"queue_empty"};
   });return Response.json({success:true,...r});
  }
  if(request.method==="POST"&&u.pathname==="/ack"){
   const b=await request.json(),id=String(b.signalId||""),client=String(b.clientId||""),status=String(b.status||"");
   if(!id||!/^[A-Za-z0-9._-]{1,80}$/.test(client)||!["accepted","rejected","observed"].includes(status))return Response.json({error:"Invalid acknowledgement"},{status:400});
   const now=Math.floor(Date.now()/1000);
   const r=await this.ctx.storage.transaction(async t=>{const k="signal:"+id,rec=await t.get(k);if(!rec)return {acknowledged:false,reason:"signal_not_found"};
    if(rec.status!=="pending")return {acknowledged:rec.status===status,status:rec.status,duplicate:true};
    if(rec.leaseClient&&rec.leaseClient!==client)return {acknowledged:false,reason:"lease_owner_mismatch"};
    rec.status=status;rec.ackAt=now;rec.result=String(b.reason||status).slice(0,240);await t.put(k,rec);return {acknowledged:true,status};
   });return Response.json({success:Boolean(r.acknowledged),...r},{status:r.acknowledged?200:409});
  }

  if(request.method==="POST"&&u.pathname==="/basket-opened"){
   const event=await request.json(),id=String(event.signalId),now=new Date().toISOString();
   const result=await this.ctx.storage.transaction(async t=>{
    const key="trade:"+id;
    let rec=await t.get(key);
    if(!rec){
     rec={signalId:id,clientId:String(event.clientId),marketId:String(event.marketId),market:String(event.market||event.marketId),
      category:String(event.category||""),direction:String(event.direction),entryPrice:Number(event.entryPrice),
      stopLoss:Number(event.stopLoss),tp1:Number(event.tp1),tp2:Number(event.tp2),positions:{},openPositions:{},
      dealTickets:[],notifications:{},createdAt:now,updatedAt:now};
     const ids=(await t.get("trade_ids"))||[];ids.push(id);if(ids.length>1000)ids.splice(0,ids.length-1000);await t.put("trade_ids",ids);
    }
    if(rec.clientId!==String(event.clientId))return {success:false,error:"client_id_mismatch"};
    rec.openPositions||={};
    let added=0;
    for(const p of event.positions){
     const positionId=String(p.positionId);
     if(rec.positions[positionId]||rec.openPositions[positionId])continue;
     rec.openPositions[positionId]={...p,positionId,status:"OPEN"};
     added++;
    }
    rec.updatedAt=now;await t.put(key,rec);
    return {success:true,duplicate:added===0,trade:summarizeTradeRecord(rec)};
   });
   return Response.json(result);
  }
  if(request.method==="POST"&&u.pathname==="/trade-event"){
   const event=await request.json(),id=String(event.signalId),dealTicket=String(event.dealTicket),positionId=String(event.positionId),now=new Date().toISOString();
   const result=await this.ctx.storage.transaction(async t=>{
    const key="trade:"+id;
    let rec=await t.get(key);
    if(!rec){
     rec={signalId:id,clientId:String(event.clientId),marketId:String(event.marketId),market:String(event.market||event.marketId),
      category:String(event.category||""),direction:String(event.direction),entryPrice:Number(event.entryPrice),
      stopLoss:Number(event.stopLoss),tp1:Number(event.tp1),tp2:Number(event.tp2),positions:{},dealTickets:[],
      notifications:{},createdAt:now,updatedAt:now};
     const ids=(await t.get("trade_ids"))||[];ids.push(id);if(ids.length>1000)ids.splice(0,ids.length-1000);await t.put("trade_ids",ids);
    }
    if(rec.clientId!==String(event.clientId))return {success:false,error:"client_id_mismatch"};
    const duplicate=rec.dealTickets.includes(dealTicket);
    if(!duplicate){
     rec.positions[positionId]={...event,dealTicket,positionId,closed:true};
     rec.dealTickets.push(dealTicket);rec.updatedAt=now;
     const summary=summarizeTradeRecord(rec);
     if(summary.tp1Complete&&!rec.notifications.TP1_HIT)
      rec.notifications.TP1_HIT={status:"pending",createdAt:now,snapshot:summary};
     if(summary.terminalOutcome&&!rec.notifications[summary.terminalOutcome])
      rec.notifications[summary.terminalOutcome]={status:"pending",createdAt:now,snapshot:summary};
     await t.put(key,rec);
    }
    return {success:true,duplicate,trade:summarizeTradeRecord(rec),
     notifications:Object.entries(rec.notifications).map(([notificationId,value])=>({id:notificationId,signalId:id,...value}))};
   });
   return Response.json(result);
  }
  if(request.method==="POST"&&u.pathname==="/trade-notification-ack"){
   const b=await request.json(),id=String(b.signalId||""),notificationId=String(b.notificationId||"");
   const r=await this.ctx.storage.transaction(async t=>{
    const rec=await t.get("trade:"+id);if(!rec||!rec.notifications||!rec.notifications[notificationId])return {acknowledged:false};
    rec.notifications[notificationId].status="sent";rec.notifications[notificationId].sentAt=new Date().toISOString();
    await t.put("trade:"+id,rec);return {acknowledged:true};
   });
   return Response.json({success:Boolean(r.acknowledged),...r},{status:r.acknowledged?200:404});
  }
  if(request.method==="GET"&&u.pathname==="/trades"){
   const ids=(await this.ctx.storage.get("trade_ids"))||[];
   const trades=[],notifications=[];
   for(const id of ids.slice(-200).reverse()){
    const rec=await this.ctx.storage.get("trade:"+id);if(!rec)continue;
    trades.push(summarizeTradeRecord(rec));
    for(const [notificationId,value] of Object.entries(rec.notifications||{}))
     if(value.status==="pending")notifications.push({id:notificationId,signalId:id,...value});
   }
   return Response.json({success:true,trades,notifications});
  }
  if(request.method==="GET"&&u.pathname==="/health"){const ids=(await this.ctx.storage.get("queue_ids"))||[];let pending=0;for(const id of ids){const x=await this.ctx.storage.get("signal:"+id);if(x&&x.status==="pending")pending++;}return Response.json({success:true,queueDepth:pending});}
  return Response.json({error:"Not found"},{status:404});
 }
}


export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key"
    };
    const reply = (body, status = 200) => Response.json(body, { status, headers: cors });
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST" && request.method !== "GET") return reply({ error: "Method not allowed" }, 405);
    if (!env.SIGNAL_API_KEY) return reply({ error: "Worker secret is not configured" }, 500);
    if (request.headers.get("X-API-Key") !== env.SIGNAL_API_KEY) return reply({ error: "Unauthorized" }, 401);

    const url = new URL(request.url);
    // Separate research-shadow notification path. It cannot authorize R10, production,
    // MT5, or ordinary signal events and does not alter the production R10 provider gate.
    if (url.pathname === "/shadow/research" && request.method === "POST") {
      let d;
      try { d = await request.json(); } catch { return reply({ error: "Invalid JSON" }, 400); }
      const allowedMarkets = new Set(["R_25", "R_50", "R_75", "JD75", "JD100", "CRASH500", "BOOM500", "frxXAUUSD", "1HZ75V", "R_100", "JD25", "JD50", "CRASH100", "BOOM100", "RB100", "RB200", "stpRNG3", "STPIDX300"]);
      const allowedStrategies = new Set([
        "M15_M5_EMA_PULLBACK",
        "M5_BREAKOUT_M1_RETEST",
        "M5_BREAKOUT_M5_RETEST_M15_CONFIRM",
        "STEP300_0P50_THRESHOLD",
        "R75_M15_COUNTERTREND_EXPANSION_V1",
        "JD75_M15_COUNTERTREND_EXPANSION_V1",
        "1HZ75V_M15_COUNTERTREND_EXPANSION_V1",
        "R_100_M15_COUNTERTREND_EXPANSION_V1"
      ]);
      const pilotMarket = ["RB100", "BOOM100"].includes(String(d.marketId || ""));
      const liveAlertPilot = d.source === "RESEARCH_LIVE_ALERT_PILOT" &&
        d.event === "new_signal" && d.pilot === true && d.alertMode === "LIVE_MARKET_PILOT" &&
        d.paper === false && d.live === false && d.status === "PILOT" &&
        d.marketMode === "LIVE_MARKET" && d.executionMode === "DEMO_MANUAL" && pilotMarket;
      const promotedJd75Alert = d.source === "RESEARCH_PROMOTED" &&
        d.event === "new_signal" && d.strategyId === "JD75_M15_COUNTERTREND_EXPANSION_V1" &&
        d.marketId === "JD75" && d.timeframe === "M15" && d.paper === false &&
        d.live === false && d.status === "ACTIVE" && d.marketMode === "LIVE_MARKET" &&
        d.executionMode === "DEMO_MANUAL" && d.forwardTest === true &&
        d.brokerExecutionAllowed === false;
      const shadowAlert = d.source === "RESEARCH_SHADOW" && d.event === "new_signal" &&
        d.paper === true && d.live === false && d.status === "SHADOW" &&
        d.marketMode === "LIVE_MARKET" && d.executionMode === "DEMO_MANUAL" &&
        String(d.marketId || "").trim().toUpperCase() !== "R_75";
      const r75CountertrendAlert = d.source === "RESEARCH_SHADOW" &&
        d.event === "new_signal" && d.strategyId === "R75_M15_COUNTERTREND_EXPANSION_V1" &&
        d.marketId === "R_75" && d.timeframe === "M15" &&
        d.paper === true && d.live === false && d.status === "SHADOW" &&
        d.marketMode === "LIVE_MARKET" && d.executionMode === "DEMO_MANUAL" &&
        d.forwardTest === true && d.brokerExecutionAllowed === false &&
        Number.isFinite(Number(d.entry)) && Number(d.entry) > 0 &&
        Number.isFinite(Number(d.atrAtSignal)) && Number(d.atrAtSignal) > 0 &&
        Number(d.holdingCandles) === 24 && Number(d.macroMoveThresholdAtr) === 4;
      const step300ForwardAlert = d.source === "STEP300_FORWARD_TEST" &&
        d.event === "new_signal" && d.strategyId === "STEP300_0P50_THRESHOLD" &&
        ["stpRNG3", "STPIDX300"].includes(String(d.marketId || "")) &&
        d.paper === true && d.live === false && d.status === "PAPER" &&
        d.marketMode === "LIVE_MARKET" && d.executionMode === "DEMO_MANUAL" &&
        d.timeframe === "M5" && d.entryTimeframe === "M5" &&
        d.forwardTest === true && d.brokerExecutionAllowed === false;
      const jd75Outcome = d.source === "RESEARCH_SHADOW" && d.event === "outcome" &&
        d.strategyId === "JD75_M15_COUNTERTREND_EXPANSION_V1" && d.marketId === "JD75" &&
        d.timeframe === "M15" && d.paper === true && d.live === false &&
        d.status === "SHADOW" && d.marketMode === "LIVE_MARKET" &&
        d.executionMode === "DEMO_MANUAL" && d.forwardTest === true &&
        d.brokerExecutionAllowed === false;
      const promotedJd75Outcome = d.source === "RESEARCH_PROMOTED" && d.event === "outcome" &&
        d.strategyId === "JD75_M15_COUNTERTREND_EXPANSION_V1" && d.marketId === "JD75" &&
        d.timeframe === "M15" && d.paper === false && d.live === false &&
        d.status === "ACTIVE" && d.marketMode === "LIVE_MARKET" &&
        d.executionMode === "DEMO_MANUAL" && d.forwardTest === true &&
        d.brokerExecutionAllowed === false;
      if (!liveAlertPilot && !promotedJd75Alert && !promotedJd75Outcome && !shadowAlert && !step300ForwardAlert && !r75CountertrendAlert && !jd75Outcome) {
        return reply({ error: "Research route accepts approved active JD75 alerts, approved shadow alerts, Step Index 300 forward-test events, or RB100/BOOM100 live-alert pilot events" }, 403);
      }
      if (!allowedMarkets.has(String(d.marketId || "")) || isVolatility10Alert(d)) {
        return reply({ error: "Market is not allowed on the research route" }, 403);
      }
      if (liveAlertPilot && !pilotMarket) {
        return reply({ error: "Live-alert pilot is restricted to RB100 and BOOM100" }, 403);
      }
      if (!allowedStrategies.has(String(d.strategyId || ""))) {
        return reply({ error: "Unapproved research strategy" }, 403);
      }
      if (!d.signalId || !/^[A-Za-z0-9._:-]{1,120}$/.test(String(d.signalId))) {
        return reply({ error: "Invalid signalId" }, 400);
      }
      if (!["BUY", "SELL"].includes(String(d.direction || ""))) return reply({ error: "Invalid direction" }, 400);
      if (jd75Outcome || promotedJd75Outcome) {
        const validOutcomes = new Set(["TP1_HIT","SL_HIT","EXPIRED","AMBIGUOUS"]);
        if (!validOutcomes.has(String(d.outcome))) return reply({ error: "Invalid JD75 outcome" }, 400);
        if (!Number.isFinite(Number(d.entry)) || Number(d.entry) <= 0 ||
            !Number.isFinite(Number(d.exitPrice)) || Number(d.exitPrice) <= 0 ||
            !Number.isFinite(Number(d.R)) || !Number.isFinite(Number(d.exitEpoch)) ||
            !Number.isInteger(Number(d.barsHeld)) || Number(d.barsHeld) < 0 ||
            !["BUY","SELL"].includes(String(d.direction))) return reply({ error: "Invalid JD75 outcome fields" }, 400);
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return reply({ error: "Telegram secrets are not configured" }, 500);
        const outcomeLabels = {TP1_HIT:"✅ TAKE PROFIT 1 HIT",SL_HIT:"❌ STOP LOSS HIT",EXPIRED:"⌛ SIGNAL TIMED OUT",AMBIGUOUS:"⚠️ OUTCOME AMBIGUOUS"};
        const message = [
          "📊 DERIV SIGNAL ASSISTANT — JUMP 75",
          "M15 • COUNTERTREND EXPANSION • PROMOTED ACTIVE SIGNAL",
          "━━━━━━━━━━━━━━━━",
          outcomeLabels[d.outcome],
          "Direction: " + d.direction,
          "Entry: " + Number(d.entry),
          "Exit/reference price: " + Number(d.exitPrice),
          "Result: " + Number(d.R).toFixed(3) + "R",
          "Completed candles held: " + Number(d.barsHeld),
          "Signal ID: " + String(d.signalId).slice(0, 100),
          "━━━━━━━━━━━━━━━━",
          "PROMOTED SIGNAL PERFORMANCE UPDATE. Manual confirmation only; no broker queue or automatic execution."
        ].join("\n");
        const telegramResponse = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
        });
        let telegramResult = {};
        try { telegramResult = await telegramResponse.json(); } catch {}
        if (!telegramResponse.ok || !telegramResult.ok) return reply({ error: "Telegram delivery failed" }, 502);
        return reply({ success: true, message: promotedJd75Outcome ? "Promoted JD75 outcome notification delivered" : "JD75 outcome Telegram notification delivered" });
      }
      if (r75CountertrendAlert) {
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return reply({ error: "Telegram secrets are not configured" }, 500);
        const extension = Number(d.ema20ExtensionAtr);
        const message = [
          "📊 DERIV SIGNAL ASSISTANT — VOLATILITY 75",
          "M15 • COUNTERTREND EXPANSION • FORWARD RESEARCH",
          "━━━━━━━━━━━━━━━━",
          "Strategy: " + String(d.strategyLabel || d.strategyId).slice(0, 100),
          "Direction: " + d.direction,
          "Reference entry: " + Number(d.entry),
          "EMA20 extension: " + (Number.isFinite(extension) ? extension.toFixed(2) : "unknown") + " ATR (" + (d.ema20ExtensionPass ? "within 1.25 ATR" : "over 1.25 ATR") + ")",
          "Research horizon: 24 M15 candles",
          "Expansion label: 4 ATR favourable excursion",
          "Signal ID: " + String(d.signalId).slice(0, 100),
          "━━━━━━━━━━━━━━━━",
          "FORWARD RESEARCH ONLY. No stop/target or trade instruction. No MT5, broker queue, or automatic execution."
        ].join("\n");
        const telegramResponse = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
        });
        let telegramResult = {};
        try { telegramResult = await telegramResponse.json(); } catch {}
        if (!telegramResponse.ok || !telegramResult.ok) return reply({ error: "Telegram delivery failed" }, 502);
        return reply({ success: true, message: "R75 M15 countertrend forward-research alert delivered" });
      }
      if (step300ForwardAlert) {
        const entry = Number(d.entry);
        const bodyRatio = Number(d.fifthCandleBodyRatio);
        const separation = Number(d.emaSeparationMedianRanges);
        const signalEpoch = Number(d.signalEpoch);
        const entryEpoch = Number(d.entryEpoch);
        if (!Number.isFinite(entry) || entry <= 0 ||
            !Number.isFinite(bodyRatio) || bodyRatio < 0.50 || bodyRatio > 0.80 ||
            !Number.isFinite(separation) || separation < 0.50 ||
            Number(d.holdingCandles) !== 6 || Number(d.holdingMinutes) !== 30 ||
            !Number.isFinite(signalEpoch) || !Number.isFinite(entryEpoch) || entryEpoch !== signalEpoch + 300) {
          return reply({ error: "Step Index 300 alert does not match the frozen M5 forward-test schema" }, 400);
        }
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
          return reply({ error: "Telegram secrets are not configured" }, 500);
        }
        const message = [
          "📊 DERIV SIGNAL ASSISTANT — STEP INDEX 300",
          "M5 • LIVE MARKET DATA • FORWARD TEST",
          "━━━━━━━━━━━━━━━━",
          "Strategy: " + String(d.strategyLabel || d.strategyId).slice(0, 100),
          "Market: Step Index 300",
          "Direction: " + d.direction,
          "Entry: " + entry + " (next M5 candle open)",
          "Fifth candle body/range: " + (bodyRatio * 100).toFixed(1) + "%",
          "EMA20/EMA50: aligned",
          "EMA separation: " + separation.toFixed(2) + " median candle ranges",
          "Research holding window: 6 M5 candles (30 minutes)",
          "Signal ID: " + String(d.signalId).slice(0, 100),
          "━━━━━━━━━━━━━━━━",
          "FORWARD TEST / PAPER ONLY. No MT5, broker queue, or automatic order execution is enabled."
        ].join("\n");
        const telegramResponse = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
        });
        let telegramResult = {};
        try { telegramResult = await telegramResponse.json(); } catch {}
        if (!telegramResponse.ok || !telegramResult.ok) return reply({ error: "Telegram delivery failed" }, 502);
        return reply({ success: true, message: "Step Index 300 forward-test alert delivered" });
      }
      for (const field of ["entry", "stopLoss", "tp1", "tp2"]) {
        if (!Number.isFinite(Number(d[field])) || Number(d[field]) <= 0) {
          return reply({ error: "Invalid price: " + field }, 400);
        }
      }
      const entry = Number(d.entry), stop = Number(d.stopLoss), tp1 = Number(d.tp1), tp2 = Number(d.tp2);
      if (d.direction === "BUY" ? !(stop < entry && tp1 > entry && tp2 >= tp1) :
          !(stop > entry && tp1 < entry && tp2 <= tp1)) {
        return reply({ error: "Shadow price levels are inconsistent" }, 400);
      }
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
        return reply({ error: "Telegram secrets are not configured" }, 500);
      }
      const promotedJd75 = promotedJd75Alert || promotedJd75Outcome;
      const message = [
        (promotedJd75 ? "🚀 DERIV SIGNAL ASSISTANT — ACTIVE SIGNAL" : liveAlertPilot ? "📡 DERIV SIGNAL ASSISTANT — LIVE ALERT PILOT" : "📡 DERIV SIGNAL ASSISTANT — SHADOW MARKET ALERT"),
        (promotedJd75 ? "JUMP 75 • LIVE MARKET DATA • PROMOTED STRATEGY" : liveAlertPilot ? "RB100 / BOOM100 • LIVE MARKET DATA • PILOT UNDER VALIDATION" : "LIVE MARKET DATA • SHADOW / DEMO OBSERVATION"),
        "━━━━━━━━━━━━━━━━",
        "Strategy: " + String(d.strategyLabel || d.strategyId).slice(0, 100),
        "Market: " + String(d.market).slice(0, 80),
        "Direction: " + d.direction,
        "Entry: " + entry,
        "Stop Loss: " + stop,
        "Take Profit 1: " + tp1,
        "Take Profit 2: " + tp2,
        "Timeframes: " + String(d.entryTimeframe || "?") + " entry / " +
          String(d.setupTimeframe || "?") + " setup / " + String(d.confirmationTimeframe || "?") + " confirmation",
        "Signal: " + String(d.signalId).slice(0, 100),
        "━━━━━━━━━━━━━━━━",
        (promotedJd75 ? "PROMOTED SIGNAL. Verify independently; manual confirmation only. No automatic or real-money order has been placed." : liveAlertPilot ? "PILOT ALERT ONLY. Verify independently; demo/manual use only. No automatic or real-money order has been placed." : "Shadow observation only. No real-money order or automatic trade has been placed.")
      ].join("\n");
      const telegramResponse = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
      });
      let telegramResult = {};
      try { telegramResult = await telegramResponse.json(); } catch {}
      if (!telegramResponse.ok || !telegramResult.ok) return reply({ error: "Telegram delivery failed" }, 502);
      return reply({ success: true, message: promotedJd75 ? "Promoted JD75 alert delivered" : "Research shadow alert delivered" });
    }
    if (url.pathname.startsWith("/mt5/")) {
      if (["/mt5/ingest", "/mt5/next", "/mt5/ack"].includes(url.pathname) &&
          env.MT5_EXECUTION_ENABLED !== "true" && env.MT5_OBSERVATION_ENABLED !== "true") {
        return reply({ error: "MT5 execution is disabled; signal-only mode is active." }, 403);
      }
      if (url.pathname === "/mt5/next") {
        const requestedMode = url.searchParams.get("mode");
        const modeAllowed = requestedMode === "observe"
          ? env.MT5_OBSERVATION_ENABLED === "true"
          : requestedMode === "execute" && env.MT5_EXECUTION_ENABLED === "true";
        if (!modeAllowed) return reply({ error: "Requested MT5 mode is not enabled on the server." }, 403);
      }
      if (!env.EXECUTION_QUEUE) return reply({ error: "Execution queue binding is missing" }, 503);
      const q = env.EXECUTION_QUEUE.get(env.EXECUTION_QUEUE.idFromName("global-synthetic-signal-queue"));
      if (url.pathname === "/mt5/ingest" && request.method === "POST") {
        const d = await request.json();
        const reason = validateMt5Signal(d);
        if (reason) return reply({ error: reason }, 422);
        const r = await q.fetch("https://queue/enqueue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
        const v = await r.json();
        if (!r.ok || !v.success) return reply({ error: "Could not enqueue signal" }, 503);
        return reply({ success: true, message: v.duplicate ? "Signal already known" : "Signal queued", duplicate: v.duplicate, status: v.status });
      }
      if (url.pathname === "/mt5/next" && request.method === "GET") {
        const r = await q.fetch("https://queue/next?clientId=" + encodeURIComponent(url.searchParams.get("clientId") || ""));
        return reply(await r.json(), r.status);
      }
      if (url.pathname === "/mt5/ack" && request.method === "POST") {
        const r = await q.fetch("https://queue/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(await request.json()) });
        return reply(await r.json(), r.status);
      }

      if (url.pathname === "/mt5/basket-opened" && request.method === "POST") {
        const d = await request.json();
        const reason = validateMt5TradeEvent(d);
        if (reason) return reply({ error: reason }, 422);
        const r = await q.fetch("https://queue/basket-opened", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
        const v = await r.json();
        if (!r.ok || !v.success) return reply({ error: "Could not store MT5 basket-open event" }, 503);
        return reply({ success: true, accepted: true, duplicate: v.duplicate, trade: v.trade });
      }
      if (url.pathname === "/mt5/trade-event" && request.method === "POST") {
        const d = await request.json();
        const reason = validateMt5TradeEvent(d);
        if (reason) return reply({ error: reason }, 422);
        const r = await q.fetch("https://queue/trade-event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
        const v = await r.json();
        if (!r.ok || !v.success) return reply({ error: "Could not store MT5 trade closure" }, 503);
        const telegram = await deliverPendingTradeNotifications(q, v.notifications, env);
        return reply({ success: true, accepted: true, duplicate: v.duplicate, trade: v.trade, telegram });
      }
      if (url.pathname === "/mt5/trades" && request.method === "GET") {
        const r = await q.fetch("https://queue/trades");
        const v = await r.json();
        if (!r.ok || !v.success) return reply(v, r.status);
        const telegram = await deliverPendingTradeNotifications(q, v.notifications, env);
        return reply({ success: true, trades: v.trades || [], telegram });
      }
      if (url.pathname === "/mt5/health" && request.method === "GET") {
        const r = await q.fetch("https://queue/health");
        return reply(await r.json(), r.status);
      }
      return reply({ error: "Not found" }, 404);
    }
    if (request.method !== "POST") return reply({ error: "Use POST to submit an alert" }, 405);
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return reply({ error: "Telegram secrets are not configured" }, 500);
    try {
      const data = await request.json();
      // R_50 Telegram is reserved for tagged Original M15 Priority Pair alerts.
      // This filter affects notification delivery only, not scanning or MT5 routes.
      if (!shouldDeliverTelegramAlert(data, env)) {
        const reason = activePairDirectionBlock(data)
          ? "PAIR_DIRECTION_ACTIVE_FILTER"
          : isVolatility10Alert(data) ? "R10_EXCLUSIVE_PROVIDER_PAPER_ONLY" : "R_50_PRIORITY_PAIR_ONLY";
        return reply({ success: true, suppressed: true, reason });
      }
      if (isVolatility10Alert(data) && env.R10_LEGACY_ROLLBACK_ENABLED === "true") {
        const legacyRequired = ["instrument","timeframe","direction","signalTimestamp","strategyVersion",
          "ema12","ema26","ema100","atr14","referenceEntryPrice","stopLoss","takeProfit","providerId"];
        for (const field of legacyRequired) {
          if (data[field] === undefined || data[field] === null || data[field] === "")
            return reply({error:"Missing legacy Volatility 10 field: "+field},400);
        }
        if (data.status !== "PAPER" || data.paper !== true || data.live === true)
          return reply({error:"Legacy rollback route accepts paper signals only"},403);
        const message = [
          "DERIV SIGNAL ASSISTANT — VOLATILITY 10",
          "LEGACY ROLLBACK — PAPER SIGNAL — NO LIVE EXECUTION",
          "━━━━━━━━━━━━━━━━",
          "Instrument: "+data.instrument,
          "Timeframe: "+data.timeframe,
          "Direction: "+data.direction,
          "Signal time (UTC): "+data.signalTimestamp,
          "Strategy: "+data.strategyVersion,
          "EMA 12 / 26 / 100: "+[data.ema12,data.ema26,data.ema100].join(" / "),
          "ATR 14: "+data.atr14,
          "Reference entry: "+data.referenceEntryPrice,
          "Stop loss: "+data.stopLoss,
          "Take profit: "+data.takeProfit,
          "Provider: "+data.providerId,
          "Status: PAPER",
          "━━━━━━━━━━━━━━━━",
          "Legacy rollback notification only. No broker order was placed."
        ].join("\n");
        const telegramURL=`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
        const telegramResponse=await fetch(telegramURL,{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:message})});
        const result=await telegramResponse.json();
        if(!telegramResponse.ok||!result.ok)return reply({error:"Telegram delivery failed"},502);
        return reply({success:true,message:"Legacy Volatility 10 paper alert delivered"});
      }
      if (isVolatility10Alert(data) && env.R10_LEGACY_ROLLBACK_ENABLED !== "true") {
        const required = ["timeframe", "direction", "signalTimestamp", "strategyVersion", "signalId",
          "entry", "stopLoss", "target", "atr14", "atrPercentile", "h4Structure", "h1Structure", "providerId", "utcHour"];
        for (const field of required) {
          if (data[field] === undefined || data[field] === null || data[field] === "") {
            return reply({ error: "Missing Volatility 10 field: " + field }, 400);
          }
        }
        if (data.status !== "PAPER" || data.paper !== true || data.live !== false ||
            data.brokerExecutionAllowed !== false || data.forwardTest !== true ||
            data.strategyVersion !== "volatility10_transition_lowvol_1r_forward_v1" ||
            data.providerId !== "volatility10_transition_lowvol_1r_forward_v1" ||
            data.timeframe !== "M5" || data.event !== "new_signal" ||
            !["BUY","SELL"].includes(String(data.direction)) ||
            !Number.isFinite(Number(data.entry)) || !Number.isFinite(Number(data.stopLoss)) ||
            !Number.isFinite(Number(data.target)) || Number(data.atrPercentile) >= 0.33) {
          return reply({ error: "Volatility 10 route accepts only the frozen forward-test paper schema" }, 403);
        }
        const h1Aligned = data.direction === "BUY"
          ? data.h1Structure === "BULLISH"
          : data.h1Structure === "BEARISH";
        if (!h1Aligned) {
          return reply({ error: "R10 forward-test signal requires H1 structure aligned with direction" }, 403);
        }
        if (data.direction === "BUY" ? !(Number(data.stopLoss)<Number(data.entry) && Number(data.target)>Number(data.entry)) :
            !(Number(data.stopLoss)>Number(data.entry) && Number(data.target)<Number(data.entry))) {
          return reply({ error: "R10 entry, stop and 1R target are inconsistent" }, 400);
        }
        if (!env.EXECUTION_QUEUE) return reply({ error: "R10 idempotency store is unavailable" }, 503);
        const q = env.EXECUTION_QUEUE.get(env.EXECUTION_QUEUE.idFromName("global-synthetic-signal-queue"));
        const reserve = await q.fetch("https://queue/r10-delivery-reserve", {
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({signalId:data.signalId})
        });
        const reservation = await reserve.json();
        if (!reserve.ok || !reservation.success) return reply({ error:"R10 delivery reservation failed" },503);
        if (reservation.duplicate || reservation.inFlight)
          return reply({ success:true, duplicate:Boolean(reservation.duplicate), inFlight:Boolean(reservation.inFlight), message:"R10 Telegram delivery already reserved or sent" });
        const setup = data.m5Setup || {};
        const message = [
          "VOLATILITY 10 — FORWARD TEST — NO TRADE EXECUTED",
          "━━━━━━━━━━━━━━━━",
          "Market: Volatility 10 Index (R_10)",
          "Direction: " + data.direction,
          "Signal ID: " + String(data.signalId).slice(0,100),
          "Signal timestamp (UTC): " + data.signalTimestamp,
          "Entry/reference price: " + data.entry,
          "Stop loss: " + data.stopLoss,
          "1R target: " + data.target,
          "H4 structure: " + data.h4Structure,
          "H1 structure: " + data.h1Structure,
          "M5 setup: " + JSON.stringify(setup).slice(0,400),
          "M5 ATR(14): " + data.atr14,
          "ATR percentile: " + data.atrPercentile,
          "UTC hour: " + data.utcHour,
          "Strategy version: " + data.strategyVersion,
          "Spread: " + (data.spread == null ? "unavailable" : data.spread),
          "Quote age: " + (data.quoteAgeSeconds == null ? "unavailable" : data.quoteAgeSeconds + "s"),
          "Entry delay: " + (data.entryDelaySeconds == null ? "unavailable" : data.entryDelaySeconds + "s"),
          "━━━━━━━━━━━━━━━━",
          "FORWARD TEST / PAPER ONLY. No broker order was placed, queued, authorized, or executed."
        ].join("\n");
        try {
          const telegramURL = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
          const telegramResponse = await fetch(telegramURL, {
            method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text:message})
          });
          const result = await telegramResponse.json();
          if (!telegramResponse.ok || !result.ok) throw new Error("Telegram delivery failed");
          const ack = await q.fetch("https://queue/r10-delivery-ack", {
            method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({signalId:data.signalId})
          });
          if (!ack.ok) throw new Error("R10 delivery acknowledgement failed");
          return reply({success:true,message:"R10 forward-test Telegram alert delivered"});
        } catch (error) {
          await q.fetch("https://queue/r10-delivery-release", {
            method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({signalId:data.signalId})
          });
          return reply({error:"R10 Telegram delivery failed; reservation released for retry"},502);
        }
      }
      let message;

      if (data.event === "daily_summary") {
        message = String(data.message || data.text || "").trim();
        if (!message) return reply({ error: "Daily report message is empty" }, 400);
        if (message.length > 3900) return reply({ error: "Daily report is too long" }, 400);
      } else {
        const required = ["market", "direction", "entry", "stopLoss", "tp1", "tp2"];
        for (const field of required) {
          if (data[field] === undefined || data[field] === null || data[field] === "") {
            return reply({ error: `Missing field: ${field}` }, 400);
          }
        }
        const direction = String(data.direction).toUpperCase();
        if (!["BUY", "SELL"].includes(direction)) return reply({ error: "Direction must be BUY or SELL" }, 400);
        for (const field of ["entry", "stopLoss", "tp1", "tp2"]) {
          if (!Number.isFinite(Number(data[field]))) return reply({ error: `Invalid number: ${field}` }, 400);
        }
        const market = String(data.market).slice(0, 80);
        const sourceIdentity = data.source === "R75_M15_COUNTERTREND"
          ? { header: "📊 DERIV SIGNAL ASSISTANT — VOLATILITY 75", label: "M15 COUNTERTREND EXPANSION · VIRTUAL SHADOW" }
          : data.source === "PROMOTED_MTF"
          ? { header: "🚀 DERIV SIGNAL ASSISTANT — PROMOTED MTF", label: "PROMOTED MULTI-TIMEFRAME" }
          : data.source === "LEGACY_15M"
            ? { header: "📊 DERIV SIGNAL ASSISTANT — ORIGINAL 15-MINUTE", label: "ORIGINAL 15-MINUTE SYSTEM" }
            : { header: "DERIV SIGNAL ASSISTANT", label: "SIGNAL SOURCE NOT SPECIFIED" };
        const strategyProfileLine = data.strategyProfile
          ? String(data.strategyProfile).includes("_CANDIDATE_")
            ? "🧪 CANDIDATE SIGNAL — PAPER ONLY: " + String(data.strategyProfile).slice(0, 60)
            : "🧪 Paper profile: " + String(data.strategyProfile).slice(0, 60)
          : null;

        if (data.event === "outcome") {
          const outcomes = {
            TP1_HIT: {
              title: "✅ TAKE PROFIT 1 HIT",
              description: "Price reached the first take-profit level."
            },
            TP2_HIT: {
              title: "✅ TAKE PROFIT 2 HIT",
              description: "Price reached the second take-profit level."
            },
            SL_HIT: {
              title: "❌ STOP LOSS HIT",
              description: "Price reached the stop-loss level before TP1."
            },
            SL_AFTER_TP1: {
              title: "⚠️ STOP LOSS AFTER TP1",
              description: "TP1 was reached, then price returned to the stop-loss level. The final result depends on the configured partial-exit rules."
            },
            EXPIRED: {
              title: "⌛ SIGNAL EXPIRED",
              description: "The signal reached its expiry condition without a confirmed terminal take-profit or stop-loss outcome."
            },
            AMBIGUOUS: {
              title: "⚠️ OUTCOME AMBIGUOUS",
              description: "Available candle data could not establish a reliable final outcome. This signal is not counted as a win or loss."
            }
          };
          const outcome = outcomes[data.outcome];
          if (!outcome) return reply({ error: "Invalid outcome type" }, 400);
          if (!data.signalId) return reply({ error: "Missing signalId" }, 400);
          const priorityLines = data.priorityTier === "RESEARCH_PRIORITY" ? [
            String(data.priorityLabel || "PRIORITY PAIR — RESEARCH WATCH"),
            "Historical " + String(data.priorityMetricName || "directional follow-through") + ": " +
              Number(data.priorityMetricPct).toFixed(1) + "% (not a strategy win rate)"
          ] : [];
          message = [
            sourceIdentity.header,
            sourceIdentity.label,
            strategyProfileLine,
            outcome.title,
            ...priorityLines,
            "━━━━━━━━━━━━━━━━",
            `📊 Market: ${market}`,
            `📈 Direction: ${direction}`,
            `🎯 Entry: ${data.entry}`,
            `🛑 Stop Loss: ${data.stopLoss}`,
            `💰 TP1: ${data.tp1}`,
            `💰 TP2: ${data.tp2}`,
            data.currentPrice !== undefined ? `📍 Observed price: ${data.currentPrice}` : null,
            `🔖 Signal: ${String(data.signalId).slice(0, 60)}`,
            "━━━━━━━━━━━━━━━━",
            outcome.description,
            "⚠️ Signal monitoring update, not a trade execution."
          ].filter(Boolean).join("\n");
        } else {
          if (data.event && data.event !== "new_signal") return reply({ error: "Invalid event type" }, 400);
          if (data.event === "new_signal" && !data.signalId) return reply({ error: "Missing signalId" }, 400);
          const priorityLines = data.priorityTier === "RESEARCH_PRIORITY" ? [
            String(data.priorityLabel || "PRIORITY PAIR — RESEARCH WATCH"),
            "Historical " + String(data.priorityMetricName || "directional follow-through") + ": " +
              Number(data.priorityMetricPct).toFixed(1) + "% (not a strategy win rate)"
          ] : [];
          message = [
            sourceIdentity.header,
            sourceIdentity.label,
            strategyProfileLine,
            "🆕 NEW SIGNAL ALERT",
            ...priorityLines,
            "━━━━━━━━━━━━━━━━",
            `📊 Market: ${market}`,
            `🏅 Quality: ${data.quality ? String(data.quality) : Number.isFinite(Number(data.score)) ? `ENGINE SCORE ${Number(data.score)}/100 (not a win-rate)` : "NOT PROVIDED"}`,
            `⏱ Timeframes: ${data.entryTimeframe || (data.source === "LEGACY_15M" ? "M15" : "Not provided")} entry / ${data.setupTimeframe || "Not provided"} setup / ${data.confirmationTimeframe || "Not provided"} confirmation`,
            `📈 Direction: ${direction}`,
            `🎯 Entry: ${data.entry}`,
            `🛑 Stop Loss: ${data.stopLoss}`,
            `💰 Take Profit 1: ${data.tp1}`,
            `💰 Take Profit 2: ${data.tp2}`,
            data.livePrice !== undefined ? `📍 Live price at alert: ${data.livePrice}` : null,
            data.signalAgeSeconds !== undefined ? `⏱ Signal age: ${Math.round(Number(data.signalAgeSeconds))}s` : null,
            data.priceValidation === "PASS" ? `✅ Entry distance check: PASS (${data.entryDeviationR}R)` : null,
            data.candleEpoch !== undefined ? `⌛ Valid until: ${new Date((Number(data.candleEpoch) + Number(data.validityMinutes || 60) * 60) * 1000).toLocaleString("en-GB", { timeZone: "Africa/Kampala", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })} (Uganda time)` : null,
            data.signalId ? `🔖 Signal: ${String(data.signalId).slice(0, 60)}` : null,
            "━━━━━━━━━━━━━━━━",
            "⚠️ Signal only. Verify conditions before trading; no trade is executed automatically."
          ].filter(Boolean).join("\n");
        }
      }

      const telegramURL = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
      const telegramResponse = await fetch(telegramURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message })
      });
      const result = await telegramResponse.json();
      if (!telegramResponse.ok || !result.ok) return reply({ error: "Telegram delivery failed" }, 502);
      return reply({ success: true, message: "Telegram alert delivered" });
    } catch (error) {
      return reply({ error: "Invalid request or delivery error" }, 400);
    }
  }
};

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {detectLatest, updateJournal, STRATEGY_ID} = require("../r75_m15_countertrend_expansion");

function makeCandles() {
  const rows=[];
  let price=1000;
  for(let i=0;i<40;i++){
    const open=price;
    const delta = i>=36 && i<=38 ? -2 : (i===39 ? 12 : 0.2);
    const close=open+delta;
    rows.push({epoch:900*(i+1),open,high:Math.max(open,close)+1,low:Math.min(open,close)-1,close});
    price=close;
  }
  // Make the three-candle precursor net bearish and the confirmation break upward.
  rows[36]={...rows[36],open:1100,close:1098,high:1101,low:1097};
  rows[37]={...rows[37],open:1098,close:1096,high:1099,low:1095};
  rows[38]={...rows[38],open:1096,close:1094,high:1097,low:1093};
  rows[39]={...rows[39],open:1094,close:1110,high:1111,low:1093};
  return rows;
}
test("detects completed M15 swing-break after three-candle net countertrend",()=>{
  const candles=makeCandles();
  const result=detectLatest(candles,{epoch:candles.at(-1).epoch+900,open:1110});
  assert.equal(result.direction,"BUY");
  assert.equal(result.strategyId,STRATEGY_ID);
  assert.equal(result.brokerExecutionAllowed,false);
});
test("does not create signal without the next M15 forming candle",()=>{
  assert.equal(detectLatest(makeCandles(),null),null);
});
test("journal records candidate and EMA extension classification",()=>{
  const candles=makeCandles();
  const journal=updateJournal(null,candles,{epoch:candles.at(-1).epoch+900,open:1110},2000000000);
  assert.equal(journal.signals.length,1);
  assert.equal(typeof journal.signals[0].ema20ExtensionPass,"boolean");
  assert.equal(journal.signals[0].outcomeStatus,"collecting");
  assert.equal(journal.signals[0].shadowStatus,"PENDING");
  assert.ok(journal.signals[0].stopLoss < journal.signals[0].entry);
  assert.ok(journal.signals[0].takeProfit1 > journal.signals[0].entry);
  assert.ok(journal.signals[0].takeProfit2 > journal.signals[0].takeProfit1);
});

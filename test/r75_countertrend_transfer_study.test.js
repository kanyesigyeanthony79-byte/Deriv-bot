"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { atr, summarize } = require("../scripts/r75_countertrend_transfer_study");

function candle(epoch, open, high, low, close) { return {epoch,open,high,low,close}; }

test("ATR uses true range including previous-close gaps", () => {
  const rows = [];
  for (let i=0;i<16;i++) rows.push(candle(i*900,100,101,99,100));
  rows[15] = candle(15*900,100,105,100,104);
  assert.equal(atr(rows,15,14), 31/14);
});

test("flat history produces no countertrend expansion candidates", () => {
  const rows = Array.from({length:80},(_,i)=>candle(i*900,100,101,99,100));
  const result = summarize(rows);
  assert.equal(result.rawCount,0);
  assert.equal(result.nonOverlapping.signals,0);
});

test("confirmed three-candle countertrend break is measured over next 24 bars", () => {
  const rows = Array.from({length:90},(_,i)=>candle(i*900,100,101,99,100));
  rows[26]=candle(26*900,100,100,98,99);
  rows[27]=candle(27*900,99,99,97,98);
  rows[28]=candle(28*900,98,98,96,97);
  rows[29]=candle(29*900,97,103,97,102);
  rows[30]=candle(30*900,102,102,101,102);
  rows[31]=candle(31*900,102,120,102,119);
  const result=summarize(rows);
  const event=result.events.find(x=>x.epoch===29*900);
  assert.ok(event,"expected the confirmed BUY event");
  assert.equal(event.direction,"BUY");
  assert.equal(event.entry,102);
  assert.equal(event.hit4Atr,true);
});

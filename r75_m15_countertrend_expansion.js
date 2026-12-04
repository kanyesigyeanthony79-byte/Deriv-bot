"use strict";

// R75 M15 countertrend-expansion forward research.
// Definition B: three-candle net movement against direction, then a completed
// M15 close beyond the three-candle range. Telegram observation only.
const STRATEGY_ID = "R75_M15_COUNTERTREND_EXPANSION_V1";
const MARKET_ID = "R_75";
const TIMEFRAME = "M15";
const HOLD_BARS = 24;
const MACRO_ATR = 4;
const MAX_EMA20_EXTENSION_ATR = 1.25;
// Shadow-only management profile; separate from the 4-ATR research label.
const SHADOW_STOP_ATR = 1.5;
const SHADOW_TP1_ATR = 2;
const SHADOW_TP2_ATR = 4;

function trueRange(c, previousClose) {
  return Math.max(c.high - c.low, Math.abs(c.high - previousClose), Math.abs(c.low - previousClose));
}
function atrAt(candles, index, period = 14) {
  if (index < period) return null;
  const ranges = [];
  for (let i = index - period + 1; i <= index; i++) {
    const prev = candles[i - 1];
    ranges.push(trueRange(candles[i], prev.close));
  }
  const value = ranges.reduce((a, b) => a + b, 0) / ranges.length;
  return Number.isFinite(value) && value > 0 ? value : null;
}
function emaAt(candles, index, period = 20) {
  if (index < period - 1) return null;
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  for (let i = 1; i <= index; i++) ema = candles[i].close * k + ema * (1 - k);
  return ema;
}
function validCandles(rows) {
  return (rows || []).filter(c => [c.epoch,c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.high >= Math.max(c.open,c.close,c.low) && c.low <= Math.min(c.open,c.close))
    .sort((a,b) => a.epoch-b.epoch);
}
function detectLatest(candles, forming) {
  const i = candles.length - 1;
  if (i < 20 || !forming) return null;
  const p = candles.slice(i - 3, i);
  const confirm = candles[i];
  if (p.length !== 3 || Number(forming.epoch) !== Number(confirm.epoch) + 900) return null;
  const high = Math.max(...p.map(c => c.high));
  const low = Math.min(...p.map(c => c.low));
  const net = p[2].close - p[0].open;
  const direction = net < 0 ? "BUY" : net > 0 ? "SELL" : null;
  if (!direction) return null;
  const confirmed = direction === "BUY" ? confirm.close > high : confirm.close < low;
  const atr = atrAt(candles, i);
  const ema20 = emaAt(candles, i);
  if (!atr || !ema20) return null;
  const entry = Number(forming.open);
  const extensionAtr = Math.abs(entry - ema20) / atr;
  const signalEpoch = Number(confirm.epoch);
  return {
    event: confirmed ? "new_signal" : "precursor_observation",
    confirmationPassed: confirmed,
    source: "R75_M15_COUNTERTREND_FORWARD_TEST",
    paper: true, live: false, status: "PAPER",
    marketMode: "LIVE_MARKET", executionMode: "DEMO_MANUAL",
    signalId: "R75CT-M15-" + signalEpoch + "-" + direction,
    strategyId: STRATEGY_ID, strategyLabel: "R75 M15 Countertrend Expansion v1",
    marketId: MARKET_ID, market: "Volatility 75 Index", direction,
    timeframe: TIMEFRAME, setupTimeframe: TIMEFRAME, confirmationTimeframe: TIMEFRAME,
    entryTimeframe: TIMEFRAME, signalEpoch,
    ...(confirmed ? { entry, entryEpoch: Number(forming.epoch) } : {}), atrAtSignal: atr, ema20AtSignal: ema20,
    ema20ExtensionAtr: extensionAtr,
    ema20ExtensionPass: extensionAtr <= MAX_EMA20_EXTENSION_ATR,
    precursorNetMove: net, precursorHigh: high, precursorLow: low,
    confirmationClose: confirm.close, holdingCandles: HOLD_BARS,
    macroMoveThresholdAtr: MACRO_ATR, forwardTest: true,
    brokerExecutionAllowed: false
  };
}
function updateJournal(journal, candlesInput, forming, now = Math.floor(Date.now()/1000)) {
  const candles = validCandles(candlesInput);
  journal ||= {version:1, strategyId:STRATEGY_ID, marketId:MARKET_ID, timeframe:TIMEFRAME, updatedAt:null, signals:[]};
  journal.signals ||= [];
  const candidate = detectLatest(candles, forming);
  if (candidate && !journal.signals.some(s => s.signalId === candidate.signalId)) {
    const sign = candidate.direction === "BUY" ? 1 : -1;
    const risk = candidate.atrAtSignal * SHADOW_STOP_ATR;
    const entry = candidate.entry;
    const shadowLevels = candidate.event === "new_signal" ? {
      stopLoss: entry - sign * risk,
      takeProfit1: entry + sign * candidate.atrAtSignal * SHADOW_TP1_ATR,
      takeProfit2: entry + sign * candidate.atrAtSignal * SHADOW_TP2_ATR,
      shadowRiskAtr: SHADOW_STOP_ATR, shadowTp1Atr: SHADOW_TP1_ATR, shadowTp2Atr: SHADOW_TP2_ATR,
      shadowStatus: "PENDING", shadowTp1Reached: false, shadowTp1ReachedAt: null,
      shadowResolvedAtEpoch: null, shadowObservedBars: 0, shadowNotifications: {}
    } : { shadowStatus: "NOT_APPLICABLE" };
    journal.signals.push({...candidate, ...shadowLevels,
      detectedAt:new Date(now*1000).toISOString(),
      deliveryStatus:candidate.event === "new_signal" ? "pending" : "not_applicable",
      outcomeStatus:candidate.event === "new_signal" ? "collecting" : "not_confirmed", observedBars:0});
  }
  for (const signal of journal.signals) {
    if (signal.outcomeStatus !== "collecting") continue;
    const future = candles.filter(c => c.epoch >= signal.entryEpoch && c.epoch > signal.signalEpoch);
    if (!future.length) continue;
    const observed = future.slice(0, HOLD_BARS);
    signal.observedBars = observed.length;
    const sign = signal.direction === "BUY" ? 1 : -1;
    const favorable = observed.map(c => sign > 0 ? c.high - signal.entry : signal.entry - c.low);
    const adverse = observed.map(c => sign > 0 ? signal.entry - c.low : c.high - signal.entry);
    signal.maxFavorableAtr = Math.max(0, ...favorable) / signal.atrAtSignal;
    signal.maxAdverseAtr = Math.max(0, ...adverse) / signal.atrAtSignal;
    signal.macroMove4AtrReached = signal.maxFavorableAtr >= MACRO_ATR;

    // Resolve the independent virtual SL/TP path in chronological candle order.
    // If SL and a target are both inside one M15 candle, ordering is unknowable.
    if (signal.shadowStatus === "PENDING") {
      const start = Number(signal.shadowObservedBars || 0);
      for (let j = start; j < observed.length; j++) {
        const bar = observed[j];
        const sl = sign > 0 ? bar.low <= signal.stopLoss : bar.high >= signal.stopLoss;
        const tp1 = sign > 0 ? bar.high >= signal.takeProfit1 : bar.low <= signal.takeProfit1;
        const tp2 = sign > 0 ? bar.high >= signal.takeProfit2 : bar.low <= signal.takeProfit2;
        signal.shadowObservedBars = j + 1;
        if (sl && (tp1 || tp2)) {
          signal.shadowStatus = "AMBIGUOUS";
          signal.shadowReason = "SL_and_TP_touched_in_same_M15_candle";
          signal.shadowResolvedAtEpoch = bar.epoch;
          break;
        }
        if (sl) {
          signal.shadowStatus = signal.shadowTp1Reached ? "SL_AFTER_TP1" : "SL";
          signal.shadowResolvedAtEpoch = bar.epoch;
          break;
        }
        if (tp2) {
          signal.shadowStatus = "TP2";
          signal.shadowResolvedAtEpoch = bar.epoch;
          break;
        }
        if (tp1 && !signal.shadowTp1Reached) {
          signal.shadowTp1Reached = true;
          signal.shadowTp1ReachedAt = bar.epoch;
        }
      }
      if (signal.shadowStatus === "PENDING" && observed.length >= HOLD_BARS) {
        signal.shadowStatus = "TIME_EXIT";
        signal.shadowResolvedAtEpoch = observed[HOLD_BARS-1].epoch;
      }
    }
    if (observed.length >= HOLD_BARS) {
      signal.outcomeStatus = "complete";
      signal.completedAtEpoch = observed[HOLD_BARS-1].epoch;
      signal.outcome = signal.macroMove4AtrReached ? "4ATR_REACHED" : "NO_4ATR_WITHIN_24";
    }
  }
  journal.updatedAt = new Date(now*1000).toISOString();
  journal.candleCount = candles.length;
  journal.latestClosedCandleEpoch = candles.at(-1)?.epoch ?? null;
  journal.summary = {
    detected:journal.signals.length,
    collecting:journal.signals.filter(s=>s.outcomeStatus==="collecting").length,
    completed:journal.signals.filter(s=>s.outcomeStatus==="complete").length,
    macroMoves:journal.signals.filter(s=>s.outcome==="4ATR_REACHED").length,
    extensionPass:journal.signals.filter(s=>s.ema20ExtensionPass).length,
    extensionFail:journal.signals.filter(s=>!s.ema20ExtensionPass).length,
    telegramSent:journal.signals.filter(s=>s.deliveryStatus==="sent").length,
    telegramFailed:journal.signals.filter(s=>s.deliveryStatus==="failed").length,
    shadowPending:journal.signals.filter(s=>s.shadowStatus==="PENDING").length,
    shadowTp1:journal.signals.filter(s=>s.shadowTp1Reached).length,
    shadowTp2:journal.signals.filter(s=>s.shadowStatus==="TP2").length,
    shadowSl:journal.signals.filter(s=>s.shadowStatus==="SL").length,
    shadowSlAfterTp1:journal.signals.filter(s=>s.shadowStatus==="SL_AFTER_TP1").length,
    shadowTimeExit:journal.signals.filter(s=>s.shadowStatus==="TIME_EXIT").length,
    shadowAmbiguous:journal.signals.filter(s=>s.shadowStatus==="AMBIGUOUS").length
  };
  return journal;
}
function createTelegramAlert(signal) {
  return {...signal, source:"R75_M15_COUNTERTREND", strategyProfile:"R75 M15 COUNTERTREND EXPANSION — VIRTUAL SHADOW ONLY", tp1:signal.takeProfit1, tp2:signal.takeProfit2, status:"SHADOW", paper:true, live:false,
    marketMode:"LIVE_MARKET", executionMode:"DEMO_MANUAL", brokerExecutionAllowed:false};
}
module.exports = {STRATEGY_ID, MARKET_ID, TIMEFRAME, HOLD_BARS, MACRO_ATR, MAX_EMA20_EXTENSION_ATR,
  atrAt, emaAt, detectLatest, updateJournal, createTelegramAlert};

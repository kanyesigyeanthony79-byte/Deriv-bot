"use strict";
// Deterministic, price-only candidate detectors for historical SMC/ICT/price-action research.
// All outputs are hypotheses, not trade recommendations. Caller must pass completed candles.
// Pivots are confirmed only after RIGHT bars have elapsed.
const LEFT = 3, RIGHT = 3, ATR_N = 14;
const finite = x => Number.isFinite(x);
function validate(c) {
  if (!Array.isArray(c) || c.length < 80) throw new Error("At least 80 candles required");
  for (let i=0;i<c.length;i++) {
    const x=c[i];
    if (![x.epoch,x.open,x.high,x.low,x.close].every(finite) ||
        x.high < Math.max(x.open,x.close) || x.low > Math.min(x.open,x.close))
      throw new Error("Invalid OHLC candle at index "+i);
    if (i && x.epoch <= c[i-1].epoch) throw new Error("Candles must be strictly chronological");
  }
}
function atrSeries(c,n=ATR_N) {
  const tr=c.map((x,i)=>i?Math.max(x.high-x.low,Math.abs(x.high-c[i-1].close),Math.abs(x.low-c[i-1].close)):x.high-x.low);
  return tr.map((_,i)=>i<n-1?null:tr.slice(i-n+1,i+1).reduce((a,b)=>a+b,0)/n);
}
function confirmedPivots(c,left=LEFT,right=RIGHT) {
  const highs=[],lows=[];
  for(let i=left;i<c.length-right;i++){
    const h=c[i].high,l=c[i].low;
    if(c.slice(i-left,i).every(x=>h>x.high)&&c.slice(i+1,i+right+1).every(x=>h>=x.high))highs.push({index:i,level:h,confirmedAt:i+right});
    if(c.slice(i-left,i).every(x=>l<x.low)&&c.slice(i+1,i+right+1).every(x=>l<=x.low))lows.push({index:i,level:l,confirmedAt:i+right});
  }
  return {highs,lows};
}
function candleAt(c,i){return c[i]||null;}
function buildSignals(c) {
  validate(c);
  const atr=atrSeries(c), piv=confirmedPivots(c), out=[];
  const add=(family,side,i,extra={})=>{if(i>0&&i<c.length-1&&atr[i]&&atr[i]>0)out.push({family,side,index:i,epoch:c[i].epoch,entryEpoch:c[i+1].epoch,entry:c[i+1].open,atr:atr[i],...extra});};
  const lastBefore=(arr,i)=>arr.filter(p=>p.confirmedAt<=i).at(-1)||null;
  const lastTwo=(arr,i)=>arr.filter(p=>p.confirmedAt<=i).slice(-2);
  const ema=(period)=>{const a=2/(period+1),v=[];for(let i=0;i<c.length;i++)v[i]=i?c[i].close*a+v[i-1]*(1-a):c[i].close;return v;};
  const e20=ema(20),e50=ema(50);
  for(let i=60;i<c.length-1;i++){
    const x=c[i],p=c[i-1],a=atr[i]; if(!a)continue;
    const hi=lastBefore(piv.highs,i),lo=lastBefore(piv.lows,i);
    const h2=lastTwo(piv.highs,i),l2=lastTwo(piv.lows,i);
    const bull=x.close>x.open,bear=x.close<x.open,body=Math.abs(x.close-x.open);
    const rng=Math.max(1e-12,x.high-x.low),upper=x.high-Math.max(x.open,x.close),lower=Math.min(x.open,x.close)-x.low;
    const bosUp=!!hi&&x.close>hi.level&&p.close<=hi.level;
    const bosDn=!!lo&&x.close<lo.level&&p.close>=lo.level;
    const sweepLo=!!lo&&x.low<lo.level&&x.close>lo.level;
    const sweepHi=!!hi&&x.high>hi.level&&x.close<hi.level;
    const bullFvg=i>=2&&c[i-2].high<x.low, bearFvg=i>=2&&c[i-2].low>x.high;
    const displacement=body>=0.8*a;
    const prevRange=c.slice(i-20,i),rangeHi=Math.max(...prevRange.map(z=>z.high)),rangeLo=Math.min(...prevRange.map(z=>z.low));
    const equalHighs=h2.length===2&&Math.abs(h2[0].level-h2[1].level)<=0.15*a;
    const equalLows=l2.length===2&&Math.abs(l2[0].level-l2[1].level)<=0.15*a;
    const upStruct=h2.length===2&&l2.length===2&&h2[1].level>h2[0].level&&l2[1].level>l2[0].level;
    const dnStruct=h2.length===2&&l2.length===2&&h2[1].level<h2[0].level&&l2[1].level<l2[0].level;
    // Market structure: BOS continuation and first opposing structure break (CHoCH/MSS proxy).
    if(bosUp)add("bos_close_break", "BUY",i,{level:hi.level});
    if(bosDn)add("bos_close_break","SELL",i,{level:lo.level});
    if(sweepLo&&displacement&&bull)add("choch_mss_displacement","BUY",i,{level:lo.level});
    if(sweepHi&&displacement&&bear)add("choch_mss_displacement","SELL",i,{level:hi.level});
    if(upStruct&&x.low<=e20[i]&&x.close>e20[i]&&bull)add("swing_hh_hl_pullback","BUY",i);
    if(dnStruct&&x.high>=e20[i]&&x.close<e20[i]&&bear)add("swing_lh_ll_pullback","SELL",i);
    // Liquidity / SMC-ICT price-only proxies.
    if(sweepLo)add("swing_liquidity_sweep_reclaim","BUY",i,{level:lo.level});
    if(sweepHi)add("swing_liquidity_sweep_reclaim","SELL",i,{level:hi.level});
    if(equalLows&&x.low<Math.min(...l2.map(z=>z.level))&&bull)add("equal_lows_liquidity_sweep","BUY",i);
    if(equalHighs&&x.high>Math.max(...h2.map(z=>z.level))&&bear)add("equal_highs_liquidity_sweep","SELL",i);
    if(bullFvg&&displacement&&bull)add("bullish_fvg_displacement","BUY",i);
    if(bearFvg&&displacement&&bear)add("bearish_fvg_displacement","SELL",i);
    if(bullFvg)add("bullish_fvg_formed","BUY",i);
    if(bearFvg)add("bearish_fvg_formed","SELL",i);
    // First retracement into a previously formed FVG, with a directional close.
    // The gap must have formed earlier and price must have moved away before this test.
    for(let j=Math.max(2,i-20);j<i;j++){
      const bullGap=c[j-2].high<c[j].low, bearGap=c[j-2].low>c[j].high;
      if(bullGap){
        const zLow=c[j-2].high,zHigh=c[j].low;
        const untouchedBeforeRetest=c.slice(j+1,i).every(v=>v.low>zHigh);
        if(untouchedBeforeRetest&&x.low<=zHigh&&x.high>=zLow&&bull&&x.close>zHigh)
          add("bullish_fvg_first_retracement","BUY",i,{zoneLow:zLow,zoneHigh:zHigh,formationIndex:j});
      }
      if(bearGap){
        const zLow=c[j].high,zHigh=c[j-2].low;
        const untouchedBeforeRetest=c.slice(j+1,i).every(v=>v.high<zLow);
        if(untouchedBeforeRetest&&x.high>=zLow&&x.low<=zHigh&&bear&&x.close<zLow)
          add("bearish_fvg_first_retracement","SELL",i,{zoneLow:zLow,zoneHigh:zHigh,formationIndex:j});
      }
    }
    // Order-block retest: prior confirmed BOS, last opposing candle before BOS,
    // then a later touch and directional close back out of that candle's range.
    for(let j=Math.max(61,i-20);j<i;j++){
      const priorHi=lastBefore(piv.highs,j), priorLo=lastBefore(piv.lows,j);
      const prev=c[j-1], brkUp=!!priorHi&&c[j].close>priorHi.level&&prev.close<=priorHi.level;
      const brkDn=!!priorLo&&c[j].close<priorLo.level&&prev.close>=priorLo.level;
      if(brkUp){
        let k=j-1;while(k>Math.max(0,j-5)&&c[k].close>=c[k].open)k--;
        if(c[k].close<c[k].open){
          const zLow=c[k].low,zHigh=c[k].high;
          const untouched=c.slice(j+1,i).every(v=>v.low>zHigh);
          if(untouched&&x.low<=zHigh&&x.high>=zLow&&bull&&x.close>zHigh)
            add("bullish_order_block_first_retest","BUY",i,{zoneLow:zLow,zoneHigh:zHigh,bosIndex:j});
        }
      }
      if(brkDn){
        let k=j-1;while(k>Math.max(0,j-5)&&c[k].close<=c[k].open)k--;
        if(c[k].close>c[k].open){
          const zLow=c[k].low,zHigh=c[k].high;
          const untouched=c.slice(j+1,i).every(v=>v.high<zLow);
          if(untouched&&x.high>=zLow&&x.low<=zHigh&&bear&&x.close<zLow)
            add("bearish_order_block_first_retest","SELL",i,{zoneLow:zLow,zoneHigh:zHigh,bosIndex:j});
        }
      }
    }
    // Breaker / mitigation candidates are flagged only after a zone failure and reclaim.
    if(hi&&p.close>hi.level&&x.close<hi.level&&bear)add("bearish_breaker_failure","SELL",i,{level:hi.level});
    if(lo&&p.close<lo.level&&x.close>lo.level&&bull)add("bullish_breaker_failure","BUY",i,{level:lo.level});
    // Premium/discount uses confirmed dealing range from latest confirmed opposing pivots.
    if(hi&&lo){const mid=(hi.level+lo.level)/2;if(x.close<mid&&bull&&sweepLo)add("discount_sweep_confluence","BUY",i,{mid});if(x.close>mid&&bear&&sweepHi)add("premium_sweep_confluence","SELL",i,{mid});}
    // Classical candle patterns at prior confirmed structure.
    if(lo&&lower/rng>=0.55&&bull&&x.close>lo.level)add("pinbar_support_rejection","BUY",i,{level:lo.level});
    if(hi&&upper/rng>=0.55&&bear&&x.close<hi.level)add("pinbar_resistance_rejection","SELL",i,{level:hi.level});
    if(bull&&p.close<p.open&&x.close>p.open&&x.open<p.close&&lo&&x.low<=lo.level+0.15*a)add("bullish_engulfing_at_support","BUY",i);
    if(bear&&p.close>p.open&&x.close<p.open&&x.open>p.close&&hi&&x.high>=hi.level-0.15*a)add("bearish_engulfing_at_resistance","SELL",i);
    if(p.high<c[i-2].high&&p.low>c[i-2].low&&x.close>p.high&&bull)add("inside_bar_breakout","BUY",i);
    if(p.high<c[i-2].high&&p.low>c[i-2].low&&x.close<p.low&&bear)add("inside_bar_breakout","SELL",i);
    if(upStruct&&e20[i]>e50[i]&&x.low<=e20[i]&&bull)add("two_leg_pullback_trend_proxy","BUY",i);
    if(dnStruct&&e20[i]<e50[i]&&x.high>=e20[i]&&bear)add("two_leg_pullback_trend_proxy","SELL",i);
    if(x.close>rangeHi&&bull)add("rolling_range_breakout","BUY",i,{level:rangeHi});
    if(x.close<rangeLo&&bear)add("rolling_range_breakout","SELL",i,{level:rangeLo});
    if(x.high>rangeHi&&x.close<rangeHi&&bear)add("false_break_reversal","SELL",i,{level:rangeHi});
    if(x.low<rangeLo&&x.close>rangeLo&&bull)add("false_break_reversal","BUY",i,{level:rangeLo});
    // Trendline and Fibonacci need stable pivot anchors; emit only objectively anchored proxies.
    if(h2.length===2&&l2.length===2&&x.close>h2[1].level&&bull)add("pivot_trendline_break_proxy","BUY",i);
    if(h2.length===2&&l2.length===2&&x.close<l2[1].level&&bear)add("pivot_trendline_break_proxy","SELL",i);
    if(hi&&lo){const span=hi.level-lo.level;if(span>0){const fib618=lo.level+span*0.618,fib382=lo.level+span*0.382;if(x.low<=fib618&&x.close>fib618&&bull)add("fibonacci_618_reclaim","BUY",i);if(x.high>=fib382&&x.close<fib382&&bear)add("fibonacci_382_reject","SELL",i);}}
    // Wyckoff spring/upthrust proxies require a prior 30-bar range and reclaim.
    const box=c.slice(i-30,i),boxHi=Math.max(...box.map(z=>z.high)),boxLo=Math.min(...box.map(z=>z.low));
    if(x.low<boxLo&&x.close>boxLo&&bull)add("wyckoff_spring_proxy","BUY",i,{level:boxLo});
    if(x.high>boxHi&&x.close<boxHi&&bear)add("wyckoff_upthrust_proxy","SELL",i,{level:boxHi});
    // Volatility contraction/expansion proxy; tick-volume intentionally excluded.
    const oldAtr=atr.slice(i-30,i).filter(Boolean),mean=oldAtr.length?oldAtr.reduce((u,v)=>u+v,0)/oldAtr.length:0;
    if(mean&&a<mean*0.75&&x.close>rangeHi&&bull)add("volatility_contraction_expansion","BUY",i);
    if(mean&&a<mean*0.75&&x.close<rangeLo&&bear)add("volatility_contraction_expansion","SELL",i);
  }
  return out;
}
module.exports={validate,atrSeries,confirmedPivots,buildSignals};

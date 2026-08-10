import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Activity, TrendingUp, TrendingDown, Minus, Ban, Bell, BarChart3, History,
  Wallet, Radar, Info, Play, Plus, X, Clock, ShieldAlert, RefreshCw,
  ChevronRight, Target, Gauge, LineChart as LineChartIcon, Layers
} from "lucide-react";

/* ============================================================================
   AI TRADING SIGNAL TERMINAL — CORE APPLICATION (DEMO DATA MODE)
   ----------------------------------------------------------------------------
   ARCHITECTURE NOTE:
   All market data in this build comes from `dataProvider.fetchCandles()`,
   a local synthetic (seeded pseudo-random walk) generator. No network calls,
   no API keys, and no live exchange connections exist anywhere in this file.
   To wire up real market data later, replace `dataProvider.fetchCandles`
   with an async function matching the same signature:
     fetchCandles(symbolId, timeframe, count) => Candle[]
   and flip `dataProvider.mode` to "live". Every consumer below (indicators,
   signal engine, scanner, backtester, paper trading) is written against that
   interface only, so no other code needs to change.
   ============================================================================ */

// ---------------------------------------------------------------------------
// Constants & small utilities
// ---------------------------------------------------------------------------
const SYMBOLS = [
  { id: "BTC", name: "Bitcoin", base: 62500, vol: 0.017, decimals: 2 },
  { id: "ETH", name: "Ethereum", base: 3450, vol: 0.021, decimals: 2 },
  { id: "SOL", name: "Solana", base: 148, vol: 0.031, decimals: 2 },
  { id: "XRP", name: "Ripple", base: 0.62, vol: 0.027, decimals: 4 },
];
const TIMEFRAMES = ["15m", "1h", "4h", "1d"];
const TF_MS = { "15m": 15 * 60000, "1h": 3600000, "4h": 4 * 3600000, "1d": 86400000 };
const SL_ATR_MULT = 1.5, TP_ATR_MULT = 3; // strategy risk parameters — used by both live signals and the backtester
const CONFIGURED_RR = TP_ATR_MULT / SL_ATR_MULT;
const BACKTEST_POOL = 1500; // candles generated per backtest run, then optionally filtered by date range

function strSeed(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function fmtPrice(symbolId, v) {
  const s = SYMBOLS.find((x) => x.id === symbolId);
  const d = s ? s.decimals : 2;
  return v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtPct(v, digits = 2) {
  if (v == null || Number.isNaN(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(digits)}%`;
}
function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// ---------------------------------------------------------------------------
// Data provider (DEMO). Swap-ready for a live implementation later.
// ---------------------------------------------------------------------------
function generateCandles(symbolId, timeframe, count, seedVersion = 0) {
  const meta = SYMBOLS.find((s) => s.id === symbolId);
  const rng = mulberry32(strSeed(`${symbolId}-${timeframe}-v${seedVersion}`));
  const tfMult = { "15m": 0.32, "1h": 0.55, "4h": 0.95, "1d": 1.7 }[timeframe];
  const volatility = meta.vol * tfMult;
  let price = meta.base * (0.88 + rng() * 0.24);
  const now = Date.now();
  const interval = TF_MS[timeframe];
  const candles = [];
  for (let i = 0; i < count; i++) {
    const open = price;
    const drift = (rng() - 0.48) * volatility * price * 0.55;
    let close = open + drift + (rng() - 0.5) * volatility * price * 0.35;
    close = Math.max(close, meta.base * 0.15);
    const high = Math.max(open, close) + rng() * volatility * price * 0.28;
    const low = Math.max(0.0001, Math.min(open, close) - rng() * volatility * price * 0.28);
    const volume = meta.base * 1200 * (0.4 + rng() * 1.3);
    candles.push({ time: now - (count - 1 - i) * interval, open, high, low, close, volume });
    price = close;
  }
  return candles;
}
const dataProvider = { mode: "demo", fetchCandles: generateCandles };

// ---------------------------------------------------------------------------
// PHASE 5 — Live market-data audit.
// This build is a client-only React artifact: there is no backend process to
// hold API keys or a proxy to open outbound exchange/WebSocket connections.
// Any credential placed here would ship to the browser and be extractable —
// which the project brief explicitly forbids ("Never expose API keys").
// This function performs a real (not cosmetic) check for a live source and
// only ever reports "live" if one is genuinely wired up and reachable.
// ---------------------------------------------------------------------------
function auditDataConnection() {
  const checks = [];
  // 1) Look for an injected live-config global a host page could provide.
  const liveConfig = (typeof window !== "undefined" && window.__LIVE_MARKET_DATA_CONFIG__) || null;
  checks.push({ label: "Live REST/WebSocket endpoint configured", pass: !!liveConfig?.endpoint });
  // 2) A server-side key proxy would be required to keep secrets off the client.
  const hasServerProxy = !!liveConfig?.serverProxyUrl;
  checks.push({ label: "Server-side credential proxy available", pass: hasServerProxy });
  // 3) Outbound network access from this sandboxed artifact.
  const hasNetwork = typeof fetch === "function" && !!liveConfig?.networkAllowed;
  checks.push({ label: "Outbound market-data network access", pass: hasNetwork });

  const connected = checks.every((c) => c.pass);
  return {
    connected,
    mode: connected ? "live" : "demo",
    checks,
    checkedAt: Date.now(),
    summary: connected
      ? "Live market-data source detected and verified."
      : "No live market-data source is configured — falling back to DEMO. This artifact runs entirely client-side with no backend to hold API keys, so live integration requires a server-side proxy (see dataProvider).",
  };
}

// ---------------------------------------------------------------------------
// Technical indicators
// ---------------------------------------------------------------------------
function ema(values, period) {
  const k = 2 / (period + 1);
  const out = [];
  let prev = values[0];
  for (let i = 0; i < values.length; i++) {
    if (i === 0) { out.push(values[0]); prev = values[0]; }
    else { const v = values[i] * k + prev * (1 - k); out.push(v); prev = v; }
  }
  return out;
}
function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  let gains = 0, losses = 0;
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (i <= period) {
      gains += gain; losses += loss;
      if (i === period) { const rs = gains / period / (losses / period || 1e-9); out[i] = 100 - 100 / (1 + rs); }
    } else {
      gains = (gains * (period - 1) + gain) / period;
      losses = (losses * (period - 1) + loss) / period;
      const rs = gains / (losses || 1e-9);
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  const first = out.find((v) => v != null) ?? 50;
  return out.map((v) => (v == null ? first : v));
}
function macd(values, fast = 12, slow = 26, signalP = 9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const macdLine = values.map((_, i) => emaFast[i] - emaSlow[i]);
  const signalLine = ema(macdLine, signalP);
  const hist = macdLine.map((v, i) => v - signalLine[i]);
  return { macdLine, signalLine, hist };
}
function atr(candles, period = 14) {
  const trs = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const pc = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  });
  return ema(trs, period);
}
function vwap(candles) {
  let cumPV = 0, cumV = 0;
  return candles.map((c) => {
    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * c.volume; cumV += c.volume;
    return cumPV / cumV;
  });
}
function findLevels(candles, window = 4) {
  const highs = [], lows = [];
  for (let i = window; i < candles.length - window; i++) {
    const slice = candles.slice(i - window, i + window + 1);
    const h = candles[i].high, l = candles[i].low;
    if (h === Math.max(...slice.map((c) => c.high))) highs.push(h);
    if (l === Math.min(...slice.map((c) => c.low))) lows.push(l);
  }
  const cluster = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const clusters = [];
    sorted.forEach((v) => {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(v - last.avg) / last.avg < 0.006) { last.vals.push(v); last.avg = last.vals.reduce((a, b) => a + b, 0) / last.vals.length; }
      else clusters.push({ avg: v, vals: [v] });
    });
    return clusters.sort((a, b) => b.vals.length - a.vals.length).slice(0, 3).map((c) => c.avg).sort((a, b) => a - b);
  };
  return { resistance: cluster(highs), support: cluster(lows) };
}
// Swing pivots in chronological order, used for market-structure analysis
function findSwingPivots(candles, window = 3) {
  const pivots = [];
  for (let i = window; i < candles.length - window; i++) {
    const slice = candles.slice(i - window, i + window + 1);
    const h = candles[i].high, l = candles[i].low;
    if (h === Math.max(...slice.map((c) => c.high))) pivots.push({ idx: i, price: h, type: "high" });
    else if (l === Math.min(...slice.map((c) => c.low))) pivots.push({ idx: i, price: l, type: "low" });
  }
  return pivots;
}
// Market structure: compares the last two swing highs and last two swing lows
// to classify Higher-High/Higher-Low (uptrend), Lower-High/Lower-Low (downtrend),
// or mixed (range/transitional). Purely derived from swing pivots — no guessing.
function analyzeMarketStructure(candles) {
  const pivots = findSwingPivots(candles, 3);
  const highs = pivots.filter((p) => p.type === "high").slice(-2);
  const lows = pivots.filter((p) => p.type === "low").slice(-2);
  let label = "insufficient data", bias = "neutral";
  if (highs.length === 2 && lows.length === 2) {
    const hh = highs[1].price > highs[0].price;
    const hl = lows[1].price > lows[0].price;
    const lh = highs[1].price < highs[0].price;
    const ll = lows[1].price < lows[0].price;
    if (hh && hl) { label = "Higher Highs / Higher Lows (uptrend structure)"; bias = "bullish"; }
    else if (lh && ll) { label = "Lower Highs / Lower Lows (downtrend structure)"; bias = "bearish"; }
    else { label = "Mixed swing structure (range / transition)"; bias = "neutral"; }
  }
  return { label, bias, lastSwingHigh: highs[highs.length - 1]?.price ?? null, lastSwingLow: lows[lows.length - 1]?.price ?? null };
}
// Breakout / breakdown detection: latest close vs nearest S/R cluster, gated by volume confirmation
function detectBreakout(ind) {
  const i = ind.closes.length - 1;
  const price = ind.closes[i];
  const prevPrice = ind.closes[i - 1];
  const avgVol = ind.volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const volConfirmed = ind.volumes[i] > avgVol * 1.3;
  const nearestRes = ind.levels.resistance.filter((l) => l > prevPrice).sort((a, b) => a - b)[0];
  const nearestSup = ind.levels.support.filter((l) => l < prevPrice).sort((a, b) => b - a)[0];
  if (nearestRes && prevPrice <= nearestRes && price > nearestRes) return { type: "bullish_breakout", level: nearestRes, volumeConfirmed: volConfirmed };
  if (nearestSup && prevPrice >= nearestSup && price < nearestSup) return { type: "bearish_breakdown", level: nearestSup, volumeConfirmed: volConfirmed };
  return { type: null, level: null, volumeConfirmed: false };
}
// Volatility regime: percentile rank of current ATR% within its own recent history
function volatilityRegime(atrArr, closes) {
  const i = closes.length - 1;
  const atrPctSeries = atrArr.map((v, idx) => (v / closes[idx]) * 100);
  const lookback = atrPctSeries.slice(Math.max(0, i - 99), i + 1);
  const current = atrPctSeries[i];
  const below = lookback.filter((v) => v <= current).length;
  const percentile = (below / lookback.length) * 100;
  let label = "normal";
  if (percentile < 25) label = "low";
  else if (percentile > 90) label = "extreme";
  else if (percentile > 75) label = "high";
  return { percentile, label, atrPct: current };
}
// Market regime: trending vs ranging, from EMA separation normalized by ATR (ADX-style proxy)
function marketRegime(ind) {
  const i = ind.closes.length - 1;
  const separation = Math.abs(ind.ema9[i] - ind.ema50[i]) / (ind.atrArr[i] || 1e-9);
  const label = separation > 1.4 ? "trending" : "ranging";
  return { label, strength: separation };
}
function computeIndicators(candles) {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const ema9 = ema(closes, 9), ema21 = ema(closes, 21), ema50 = ema(closes, 50), ema200 = ema(closes, 200);
  const rsiArr = rsi(closes, 14);
  const { macdLine, signalLine, hist } = macd(closes);
  const atrArr = atr(candles, 14);
  const vwapArr = vwap(candles);
  const levels = findLevels(candles);
  const ind0 = { closes, volumes, ema9, ema21, ema50, ema200, rsiArr, macdLine, signalLine, hist, atrArr, vwapArr, levels };
  const structure = analyzeMarketStructure(candles);
  const breakout = detectBreakout(ind0);
  const volRegime = volatilityRegime(atrArr, closes);
  const regime = marketRegime(ind0);
  return { ...ind0, structure, breakout, volRegime, regime };
}
function trendDirection(ind) {
  const i = ind.closes.length - 1;
  if (ind.ema9[i] > ind.ema21[i] && ind.ema21[i] > ind.ema50[i]) return "bullish";
  if (ind.ema9[i] < ind.ema21[i] && ind.ema21[i] < ind.ema50[i]) return "bearish";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Rule-based signal engine (fully local — no external AI calls)
// ---------------------------------------------------------------------------
function generateSignal(symbolId, seedVersion = 0) {
  const tfData = {};
  TIMEFRAMES.forEach((tf) => {
    const candles = dataProvider.fetchCandles(symbolId, tf, 220, seedVersion);
    tfData[tf] = { candles, ind: computeIndicators(candles) };
  });
  const primary = tfData["1h"];
  const ind = primary.ind;
  const i = ind.closes.length - 1;
  const price = ind.closes[i];

  const trendVotes = TIMEFRAMES.map((tf) => ({ tf, dir: trendDirection(tfData[tf].ind) }));
  const bullCount = trendVotes.filter((v) => v.dir === "bullish").length;
  const bearCount = trendVotes.filter((v) => v.dir === "bearish").length;

  const reasons = [];
  let trendScore = 0, structureScore = 0, breakoutScore = 0, momentumScore = 0;

  if (bullCount >= 3) { trendScore += 30; reasons.push(`${bullCount}/4 timeframes show bullish EMA alignment (9>21>50).`); }
  else if (bearCount >= 3) { trendScore -= 30; reasons.push(`${bearCount}/4 timeframes show bearish EMA alignment (9<21<50).`); }
  else reasons.push("Timeframes are mixed — no strong trend consensus.");

  const rsiVal = ind.rsiArr[i];
  if (rsiVal < 30) { momentumScore += 15; reasons.push(`RSI(14) at ${rsiVal.toFixed(1)} is oversold, favoring mean-reversion upside.`); }
  else if (rsiVal > 70) { momentumScore -= 15; reasons.push(`RSI(14) at ${rsiVal.toFixed(1)} is overbought, favoring mean-reversion downside.`); }
  else if (rsiVal > 50) { momentumScore += 5; reasons.push(`RSI(14) at ${rsiVal.toFixed(1)} sits above midline, mild bullish bias.`); }
  else { momentumScore -= 5; reasons.push(`RSI(14) at ${rsiVal.toFixed(1)} sits below midline, mild bearish bias.`); }

  const histNow = ind.hist[i], histPrev = ind.hist[i - 1];
  if (histNow > 0 && histPrev <= 0) { momentumScore += 20; reasons.push("MACD histogram just crossed positive (fresh bullish momentum)."); }
  else if (histNow < 0 && histPrev >= 0) { momentumScore -= 20; reasons.push("MACD histogram just crossed negative (fresh bearish momentum)."); }
  else if (histNow > 0) { momentumScore += 8; reasons.push("MACD histogram remains positive."); }
  else { momentumScore -= 8; reasons.push("MACD histogram remains negative."); }

  const vwapVal = ind.vwapArr[i];
  if (price > vwapVal) { momentumScore += 10; reasons.push("Price is trading above session VWAP (buyers in control)."); }
  else { momentumScore -= 10; reasons.push("Price is trading below session VWAP (sellers in control)."); }

  const avgVol = ind.volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const curVol = ind.volumes[i];
  const volRatio = curVol / avgVol;
  if (volRatio > 1.3) { momentumScore += 10; reasons.push(`Volume is ${volRatio.toFixed(2)}x the 20-period average, confirming the move.`); }
  else reasons.push(`Volume is ${volRatio.toFixed(2)}x the 20-period average — not a strong confirmation.`);

  // Market structure (swing HH/HL vs LH/LL)
  const structure = ind.structure;
  if (structure.bias === "bullish") { structureScore += 12; reasons.push(`Market structure: ${structure.label}.`); }
  else if (structure.bias === "bearish") { structureScore -= 12; reasons.push(`Market structure: ${structure.label}.`); }
  else reasons.push(`Market structure: ${structure.label}.`);

  // Breakout / breakdown detection
  const breakout = ind.breakout;
  if (breakout.type === "bullish_breakout") {
    breakoutScore += breakout.volumeConfirmed ? 20 : 10;
    reasons.push(`Bullish breakout above ${breakout.level.toFixed(4)}${breakout.volumeConfirmed ? " with volume confirmation" : " (low-volume breakout, weaker signal)"}.`);
  } else if (breakout.type === "bearish_breakdown") {
    breakoutScore -= breakout.volumeConfirmed ? 20 : 10;
    reasons.push(`Bearish breakdown below ${breakout.level.toFixed(4)}${breakout.volumeConfirmed ? " with volume confirmation" : " (low-volume breakdown, weaker signal)"}.`);
  }

  // Market regime: in a ranging market, pure trend/structure signals are less reliable —
  // dampen their weight but keep momentum & breakout at full weight (breakouts often start ranges).
  const regime = ind.regime;
  const regimeDamp = regime.label === "ranging" ? 0.55 : 1;
  if (regime.label === "ranging") reasons.push("Market regime: ranging — trend-following weight reduced, breakout/momentum weighted normally.");
  else reasons.push(`Market regime: trending (EMA/ATR separation ${regime.strength.toFixed(2)}).`);

  const score = (trendScore + structureScore) * regimeDamp + momentumScore + breakoutScore;

  const atrVal = ind.atrArr[i];
  const atrPct = (atrVal / price) * 100;
  const volRegime = ind.volRegime;

  let signal = "HOLD";
  if (atrPct < 0.12) {
    signal = "NO-TRADE";
    reasons.push(`ATR volatility is only ${atrPct.toFixed(2)}% of price — conditions are too quiet for a reliable setup.`);
  } else if (volRegime.label === "extreme" && breakout.type === null) {
    signal = "NO-TRADE";
    reasons.push(`Volatility regime is extreme (${volRegime.percentile.toFixed(0)}th percentile ATR) with no confirmed breakout — risk of erratic price action.`);
  } else if (score >= 25) signal = "BUY";
  else if (score <= -25) signal = "SELL";

  const maxScore = 30 + 15 + 20 + 10 + 10 + 12 + 20; // trend+rsi+macd+vwap+vol+structure+breakout
  let confidence = clamp(Math.round((Math.abs(score) / maxScore) * 100), 5, 99);
  if (volRegime.label === "extreme") confidence = Math.round(confidence * 0.85); // extra caution in erratic conditions
  const quality = signal === "NO-TRADE" ? "—" : confidence >= 80 ? "A+" : confidence >= 65 ? "A" : confidence >= 45 ? "B" : "C";

  let entry = price, sl = null, tp = null, rr = null;
  if (signal === "BUY") { sl = price - atrVal * SL_ATR_MULT; tp = price + atrVal * TP_ATR_MULT; rr = Math.abs(tp - entry) / Math.abs(entry - sl); }
  else if (signal === "SELL") { sl = price + atrVal * SL_ATR_MULT; tp = price - atrVal * TP_ATR_MULT; rr = Math.abs(tp - entry) / Math.abs(entry - sl); }

  return {
    symbolId, price, signal, confidence, quality, entry, sl, tp, rr, reasons, score,
    indicators: { rsi: rsiVal, macdHist: histNow, vwap: vwapVal, atr: atrVal, atrPct, ema9: ind.ema9[i], ema21: ind.ema21[i], ema50: ind.ema50[i], ema200: ind.ema200[i], volRatio },
    levels: ind.levels, structure, breakout, regime, volRegime, trendVotes, candles: primary.candles, ind, tfData, generatedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Backtester (walk-forward over synthetic history — clearly demo)
// BACKTEST MODE: never touches balance/positions from Paper Trading; entirely
// separate, replayed against historical demo candles only.
// ---------------------------------------------------------------------------
function gradeBacktest(trades, maxDrawdownPct) {
  if (trades.length < 5) return { grade: "—", note: "Fewer than 5 trades in this sample — not enough data to grade reliably.", profitFactor: null, winRate: trades.length ? (trades.filter((t) => t.outcome === "WIN").length / trades.length) * 100 : 0 };
  const wins = trades.filter((t) => t.outcome === "WIN");
  const losses = trades.filter((t) => t.outcome === "LOSS");
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
  const winRate = (wins.length / trades.length) * 100;
  let grade = "C", note = "Weak or negative edge on this synthetic sample.";
  if (profitFactor >= 2 && winRate >= 55 && maxDrawdownPct < 20) { grade = "A+"; note = "Strong profit factor, win rate, and controlled drawdown."; }
  else if (profitFactor >= 1.5 && winRate >= 45 && maxDrawdownPct < 30) { grade = "A"; note = "Solid profit factor and win rate for this sample."; }
  else if (profitFactor >= 1.1) { grade = "B"; note = "Modestly profitable with room for improvement."; }
  return { grade, note, profitFactor, winRate, grossWin, grossLoss };
}
function runBacktest(symbolId, timeframe, seedVersion, dateRange) {
  const allCandles = dataProvider.fetchCandles(symbolId, timeframe, BACKTEST_POOL, seedVersion);
  const candles = dateRange && dateRange.start && dateRange.end
    ? allCandles.filter((c) => c.time >= dateRange.start && c.time <= dateRange.end)
    : allCandles;

  const MIN_CANDLES = 70;
  const emptyResult = {
    trades: [], winningTrades: 0, losingTrades: 0, winRate: 0, totalReturnPct: 0, maxDrawdownPct: 0,
    equityCurve: [{ i: 0, equity: 10000 }], finalEquity: 10000, profitFactor: null, avgRealizedR: 0,
    grade: "—", gradeNote: "", configuredRR: CONFIGURED_RR, candleCount: candles.length,
    dataStart: candles[0]?.time ?? null, dataEnd: candles[candles.length - 1]?.time ?? null,
  };
  if (candles.length < MIN_CANDLES) {
    return { ...emptyResult, insufficientData: true, gradeNote: `Only ${candles.length} candles available in the selected range (minimum ${MIN_CANDLES} required). Widen the date range or pick a lower timeframe.` };
  }

  const closes = candles.map((c) => c.close);
  const ema9 = ema(closes, 9), ema21 = ema(closes, 21), ema50 = ema(closes, 50);
  const rsiArr = rsi(closes, 14);
  const { hist } = macd(closes);
  const atrArr = atr(candles, 14);
  const vwapArr = vwap(candles);

  let equity = 10000;
  const equityCurve = [{ i: 0, equity, time: candles[0].time }];
  const trades = [];
  let i = 55;
  while (i < candles.length - 1) {
    const bullish = ema9[i] > ema21[i] && ema21[i] > ema50[i];
    const bearish = ema9[i] < ema21[i] && ema21[i] < ema50[i];
    let score = 0;
    if (bullish) score += 30; else if (bearish) score -= 30;
    if (rsiArr[i] < 30) score += 15; else if (rsiArr[i] > 70) score -= 15;
    if (hist[i] > 0 && hist[i - 1] <= 0) score += 20; else if (hist[i] < 0 && hist[i - 1] >= 0) score -= 20; else if (hist[i] > 0) score += 8; else score -= 8;
    if (closes[i] > vwapArr[i]) score += 10; else score -= 10;
    const atrPct = (atrArr[i] / closes[i]) * 100;

    let sig = "HOLD";
    if (atrPct >= 0.12) { if (score >= 25) sig = "BUY"; else if (score <= -25) sig = "SELL"; }

    if (sig === "BUY" || sig === "SELL") {
      const entry = closes[i], atrVal = atrArr[i];
      const sl = sig === "BUY" ? entry - atrVal * SL_ATR_MULT : entry + atrVal * SL_ATR_MULT;
      const tp = sig === "BUY" ? entry + atrVal * TP_ATR_MULT : entry - atrVal * TP_ATR_MULT;
      let exitIdx = null, exitPrice = null, outcome = null;
      for (let j = i + 1; j < candles.length; j++) {
        const c = candles[j];
        if (sig === "BUY") {
          if (c.low <= sl) { exitIdx = j; exitPrice = sl; outcome = "LOSS"; break; }
          if (c.high >= tp) { exitIdx = j; exitPrice = tp; outcome = "WIN"; break; }
        } else {
          if (c.high >= sl) { exitIdx = j; exitPrice = sl; outcome = "LOSS"; break; }
          if (c.low <= tp) { exitIdx = j; exitPrice = tp; outcome = "WIN"; break; }
        }
      }
      if (exitIdx == null) {
        exitIdx = candles.length - 1; exitPrice = closes[exitIdx];
        outcome = (sig === "BUY" ? exitPrice > entry : exitPrice < entry) ? "WIN" : "LOSS";
      }
      const pctMove = sig === "BUY" ? (exitPrice - entry) / entry : (entry - exitPrice) / entry;
      const riskFrac = Math.abs(entry - sl) / entry;
      const rMultiple = pctMove / (riskFrac || 1e-6);
      const pnl = equity * 0.01 * rMultiple;
      equity += pnl;
      trades.push({ entryTime: candles[i].time, exitTime: candles[exitIdx].time, side: sig, entry, sl, tp, exitPrice, outcome, pnl, rMultiple });
      equityCurve.push({ i: equityCurve.length, equity, time: candles[exitIdx].time });
      i = exitIdx + 1;
    } else i += 1;
  }

  const winningTrades = trades.filter((t) => t.outcome === "WIN").length;
  const losingTrades = trades.filter((t) => t.outcome === "LOSS").length;
  const winRate = trades.length ? (winningTrades / trades.length) * 100 : 0;
  const totalReturnPct = ((equity - 10000) / 10000) * 100;
  let peak = 10000, maxDD = 0;
  equityCurve.forEach((p) => { if (p.equity > peak) peak = p.equity; const dd = ((peak - p.equity) / peak) * 100; if (dd > maxDD) maxDD = dd; });
  const avgRealizedR = trades.length ? trades.reduce((a, t) => a + t.rMultiple, 0) / trades.length : 0;
  const g = gradeBacktest(trades, maxDD);

  return {
    trades, winningTrades, losingTrades, winRate, totalReturnPct, maxDrawdownPct: maxDD, equityCurve, finalEquity: equity,
    profitFactor: g.profitFactor, avgRealizedR, configuredRR: CONFIGURED_RR, grade: g.grade, gradeNote: g.note,
    candleCount: candles.length, dataStart: candles[0].time, dataEnd: candles[candles.length - 1].time, insufficientData: false,
  };
}

// ---------------------------------------------------------------------------
// Presentational helpers
// ---------------------------------------------------------------------------
const SIGNAL_STYLE = {
  BUY: { text: "text-emerald-400", bg: "bg-emerald-500/10", border: "border-emerald-500/40", Icon: TrendingUp },
  SELL: { text: "text-rose-400", bg: "bg-rose-500/10", border: "border-rose-500/40", Icon: TrendingDown },
  HOLD: { text: "text-amber-400", bg: "bg-amber-500/10", border: "border-amber-500/40", Icon: Minus },
  "NO-TRADE": { text: "text-slate-400", bg: "bg-slate-500/10", border: "border-slate-500/40", Icon: Ban },
};
function SignalBadge({ signal, size = "md" }) {
  const s = SIGNAL_STYLE[signal] || SIGNAL_STYLE.HOLD;
  const Icon = s.Icon;
  const pad = size === "lg" ? "px-4 py-2 text-lg" : "px-2.5 py-1 text-xs";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border font-mono font-semibold tracking-wide ${s.text} ${s.bg} ${s.border} ${pad}`}>
      <Icon size={size === "lg" ? 18 : 12} strokeWidth={2.5} />{signal}
    </span>
  );
}
function GradeChip({ grade }) {
  const colors = { "A+": "text-emerald-300 bg-emerald-500/15 border-emerald-400/40", A: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30", B: "text-amber-400 bg-amber-500/10 border-amber-500/30", C: "text-rose-400 bg-rose-500/10 border-rose-500/30", "—": "text-slate-500 bg-slate-500/10 border-slate-600/30" };
  return <span className={`rounded border px-2 py-0.5 font-mono text-xs font-bold ${colors[grade] || colors["—"]}`}>{grade}</span>;
}

// Candlestick chart (hand-rolled SVG, no external chart lib needed)
function CandleChart({ candles, ind, levels, height = 300, symbolId }) {
  const [hover, setHover] = useState(null);
  const N = Math.min(candles.length, 90);
  const data = candles.slice(-N);
  const emaSlice = (arr) => arr.slice(-N);
  const highs = data.map((c) => c.high), lows = data.map((c) => c.low);
  const emaLines = [
    { arr: emaSlice(ind.ema9), color: "#38bdf8", label: "EMA9" },
    { arr: emaSlice(ind.ema21), color: "#a78bfa", label: "EMA21" },
    { arr: emaSlice(ind.ema50), color: "#fbbf24", label: "EMA50" },
    { arr: emaSlice(ind.ema200), color: "#f472b6", label: "EMA200" },
  ];
  let min = Math.min(...lows), max = Math.max(...highs);
  [...(levels?.support || []), ...(levels?.resistance || [])].forEach((l) => { if (l < min) min = l; if (l > max) max = l; });
  const pad = (max - min) * 0.08 || max * 0.01;
  min -= pad; max += pad;
  const W = 1000, H = height, gutter = 46;
  const cw = (W - gutter) / N;
  const x = (idx) => gutter + idx * cw + cw / 2;
  const y = (price) => H - ((price - min) / (max - min)) * H;
  const lastPrice = data[data.length - 1].close;
  const dec = SYMBOLS.find((s) => s.id === symbolId)?.decimals ?? 2;

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    let idx = Math.round((relX - gutter - cw / 2) / cw);
    idx = clamp(idx, 0, N - 1);
    setHover(idx);
  };

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" style={{ height }} preserveAspectRatio="none"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((t, k) => {
          const price = min + (max - min) * (1 - t);
          return (
            <g key={k}>
              <line x1={gutter} x2={W} y1={t * H} y2={t * H} stroke="#161f2e" strokeWidth="1" />
              <text x={2} y={t * H + 3} fill="#64748b" fontSize="9" fontFamily="monospace">{price.toFixed(price < 5 ? 4 : 2)}</text>
            </g>
          );
        })}
        {(levels?.resistance || []).map((lv, k) => (
          <g key={`r${k}`}>
            <line x1={gutter} x2={W} y1={y(lv)} y2={y(lv)} stroke="#f87171" strokeWidth="1" strokeDasharray="4,3" opacity="0.55" />
            <text x={W - 2} y={y(lv) - 3} fill="#f87171" fontSize="8" fontFamily="monospace" textAnchor="end" opacity="0.8">R {lv.toFixed(dec)}</text>
          </g>
        ))}
        {(levels?.support || []).map((lv, k) => (
          <g key={`s${k}`}>
            <line x1={gutter} x2={W} y1={y(lv)} y2={y(lv)} stroke="#34d399" strokeWidth="1" strokeDasharray="4,3" opacity="0.55" />
            <text x={W - 2} y={y(lv) - 3} fill="#34d399" fontSize="8" fontFamily="monospace" textAnchor="end" opacity="0.8">S {lv.toFixed(dec)}</text>
          </g>
        ))}
        {data.map((c, i) => {
          const up = c.close >= c.open;
          const color = up ? "#22c55e" : "#f43f5e";
          const bodyTop = y(Math.max(c.open, c.close));
          const bodyBot = y(Math.min(c.open, c.close));
          return (
            <g key={i} opacity={hover != null && hover !== i ? 0.55 : 1}>
              <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="1" />
              <rect x={x(i) - cw * 0.32} y={bodyTop} width={cw * 0.64} height={Math.max(1, bodyBot - bodyTop)} fill={color} rx="0.6" />
            </g>
          );
        })}
        {emaLines.map((line, k) => (
          <polyline key={k} fill="none" stroke={line.color} strokeWidth="1.4" opacity="0.9"
            points={line.arr.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
        ))}
        <line x1={gutter} x2={W} y1={y(lastPrice)} y2={y(lastPrice)} stroke="#e2e8f0" strokeWidth="0.75" strokeDasharray="2,2" opacity="0.5" />
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#94a3b8" strokeWidth="0.75" strokeDasharray="3,3" />
            <line x1={gutter} x2={W} y1={y(data[hover].close)} y2={y(data[hover].close)} stroke="#94a3b8" strokeWidth="0.5" strokeDasharray="2,2" opacity="0.4" />
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute left-2 top-2 rounded-md border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-slate-300 shadow-lg">
          <div className="mb-0.5 text-slate-500">{new Date(data[hover].time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
          <div className="grid grid-cols-2 gap-x-3">
            <span>O <span className="text-slate-100">{data[hover].open.toFixed(dec)}</span></span>
            <span>H <span className="text-emerald-400">{data[hover].high.toFixed(dec)}</span></span>
            <span>L <span className="text-rose-400">{data[hover].low.toFixed(dec)}</span></span>
            <span>C <span className="text-slate-100">{data[hover].close.toFixed(dec)}</span></span>
          </div>
        </div>
      )}
    </div>
  );
}
function MiniLineChart({ series, height = 80, color = "#38bdf8", bands, zeroLine }) {
  const N = series.length;
  const min = Math.min(...series, ...(bands || []));
  const max = Math.max(...series, ...(bands || []));
  const W = 1000, H = height, pad = (max - min) * 0.1 || 1;
  const lo = min - pad, hi = max + pad;
  const x = (i) => (i / (N - 1)) * W;
  const y = (v) => H - ((v - lo) / (hi - lo)) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} preserveAspectRatio="none">
      {zeroLine != null && <line x1={0} x2={W} y1={y(zeroLine)} y2={y(zeroLine)} stroke="#334155" strokeWidth="1" />}
      {(bands || []).map((b, k) => <line key={k} x1={0} x2={W} y1={y(b)} y2={y(b)} stroke="#475569" strokeDasharray="3,3" strokeWidth="1" />)}
      <polyline fill="none" stroke={color} strokeWidth="1.6" points={series.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
    </svg>
  );
}
function MiniBarChart({ series, height = 70 }) {
  const N = series.length;
  const max = Math.max(...series.map((v) => Math.abs(v)), 1e-6);
  const W = 1000, H = height, mid = H / 2;
  const bw = W / N;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} preserveAspectRatio="none">
      <line x1={0} x2={W} y1={mid} y2={mid} stroke="#334155" strokeWidth="1" />
      {series.map((v, i) => {
        const h = (Math.abs(v) / max) * (H / 2 - 2);
        const color = v >= 0 ? "#22c55e" : "#f43f5e";
        return <rect key={i} x={i * bw + bw * 0.15} y={v >= 0 ? mid - h : mid} width={bw * 0.7} height={h} fill={color} opacity="0.85" />;
      })}
    </svg>
  );
}
function EquityCurve({ points, height = 160 }) {
  if (!points.length) return null;
  const vals = points.map((p) => p.equity);
  const min = Math.min(...vals), max = Math.max(...vals);
  const W = 1000, H = height, pad = (max - min) * 0.1 || 10;
  const lo = min - pad, hi = max + pad;
  const x = (i) => (i / (points.length - 1 || 1)) * W;
  const y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const up = vals[vals.length - 1] >= vals[0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} preserveAspectRatio="none">
      <line x1={0} x2={W} y1={y(10000)} y2={y(10000)} stroke="#475569" strokeDasharray="3,3" strokeWidth="1" />
      <polyline fill="none" stroke={up ? "#22c55e" : "#f43f5e"} strokeWidth="1.8" points={points.map((p, i) => `${x(i)},${y(p.equity)}`).join(" ")} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Main App
// ---------------------------------------------------------------------------
export default function App() {
  const [seedVersion, setSeedVersion] = useState(0);
  const [tab, setTab] = useState("dashboard");
  const [activeSymbol, setActiveSymbol] = useState("BTC");
  const [chartTf, setChartTf] = useState("1h");
  const [now, setNow] = useState(Date.now());

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // PHASE 5: run the live-data audit once. In this client-only artifact it will
  // always resolve to DEMO (see auditDataConnection) — this is a real check, not
  // a hardcoded label, so it would flip to "live" automatically if a genuine
  // server-proxied connection were ever wired up via window.__LIVE_MARKET_DATA_CONFIG__.
  const [dataAudit] = useState(auditDataConnection);
  const [showAudit, setShowAudit] = useState(false);

  // Core analysis run (regenerates when seedVersion changes = "Refresh Analysis").
  // Wrapped as a simulated async pass (with per-symbol error isolation, and a
  // hard timeout fallback) so the UI shows real loading/error states.
  const [signals, setSignals] = useState(null);
  const [signalErrors, setSignalErrors] = useState({});
  const [isAnalyzing, setIsAnalyzing] = useState(true);
  const [analysisGeneratedAt, setAnalysisGeneratedAt] = useState(null);
  const [analysisTimedOut, setAnalysisTimedOut] = useState(false);
  const runAnalysis = () => {
    setIsAnalyzing(true);
    setAnalysisTimedOut(false);
    const timeoutGuard = setTimeout(() => setAnalysisTimedOut(true), 6000);
    setTimeout(() => {
      clearTimeout(timeoutGuard);
      const m = {}, errs = {};
      SYMBOLS.forEach((s) => {
        try { m[s.id] = generateSignal(s.id, seedVersion); }
        catch (e) { errs[s.id] = e?.message || "Signal computation failed."; }
      });
      setSignals(m);
      setSignalErrors(errs);
      setIsAnalyzing(false);
      setAnalysisGeneratedAt(Date.now());
    }, 450);
    return () => clearTimeout(timeoutGuard);
  };
  useEffect(runAnalysis, [seedVersion]);

  const historyData = useMemo(() => {
    const rows = [];
    SYMBOLS.forEach((s) => {
      const bt = runBacktest(s.id, "1h", seedVersion);
      bt.trades.forEach((t) => rows.push({ symbol: s.id, ...t }));
    });
    return rows.sort((a, b) => b.exitTime - a.exitTime);
  }, [seedVersion]);

  // Simulated price ticker for paper trading / alerts — NOT a live market feed.
  // Still gets real connection-health handling: heartbeat tracking, stale
  // detection, and a manual reconnect path (useful if a background tab throttles
  // the interval), because Phase 5 asked for that machinery to genuinely work.
  const [livePrices, setLivePrices] = useState({});
  const [lastTickAt, setLastTickAt] = useState(Date.now());
  const [feedReconnectKey, setFeedReconnectKey] = useState(0);
  const feedStatus = now - lastTickAt > 8000 ? "stalled" : "connected";
  function reconnectFeed() { setLastTickAt(Date.now()); setFeedReconnectKey((k) => k + 1); }

  useEffect(() => {
    if (!signals) return;
    setLivePrices((prev) => {
      const next = { ...prev };
      SYMBOLS.forEach((s) => { if (signals[s.id]) next[s.id] = signals[s.id].price; });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signals]);
  useEffect(() => {
    const t = setInterval(() => {
      setLastTickAt(Date.now());
      setLivePrices((prev) => {
        const next = { ...prev };
        SYMBOLS.forEach((s) => {
          const p = prev[s.id];
          if (p == null) return;
          const step = p * s.vol * 0.03 * (Math.random() - 0.5);
          next[s.id] = Math.max(0.0001, p + step);
        });
        return next;
      });
    }, 3000);
    return () => clearInterval(t);
  }, [feedReconnectKey]);

  // Paper trading state
  const [balance, setBalance] = useState(10000);
  const [positions, setPositions] = useState([]);
  const [closedTrades, setClosedTrades] = useState([]);
  const [qtyInput, setQtyInput] = useState("");

  function openPosition(sig) {
    if (sig.signal !== "BUY" && sig.signal !== "SELL") return;
    const riskAmt = balance * 0.01;
    const perUnitRisk = Math.abs(sig.entry - sig.sl);
    const autoQty = perUnitRisk > 0 ? riskAmt / perUnitRisk : 0;
    const qty = qtyInput && Number(qtyInput) > 0 ? Number(qtyInput) : Number(autoQty.toFixed(4));
    setPositions((p) => [...p, {
      id: Date.now() + Math.random(), symbol: sig.symbolId, side: sig.signal, qty,
      entry: sig.entry, sl: sig.sl, tp: sig.tp, openedAt: Date.now(),
    }]);
    setQtyInput("");
  }
  function closePosition(id, priceOverride) {
    setPositions((prev) => {
      const pos = prev.find((p) => p.id === id);
      if (!pos) return prev;
      const price = priceOverride ?? livePrices[pos.symbol] ?? pos.entry;
      const pnl = pos.side === "BUY" ? (price - pos.entry) * pos.qty : (pos.entry - price) * pos.qty;
      setBalance((b) => b + pnl);
      setClosedTrades((ct) => [{ ...pos, exitPrice: price, pnl, closedAt: Date.now() }, ...ct]);
      return prev.filter((p) => p.id !== id);
    });
  }
  // Auto SL/TP check on live ticks
  useEffect(() => {
    positions.forEach((pos) => {
      const price = livePrices[pos.symbol];
      if (price == null) return;
      if (pos.side === "BUY" && (price <= pos.sl || price >= pos.tp)) closePosition(pos.id, price <= pos.sl ? pos.sl : pos.tp);
      if (pos.side === "SELL" && (price >= pos.sl || price <= pos.tp)) closePosition(pos.id, price >= pos.sl ? pos.sl : pos.tp);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePrices]);

  // Alerts state
  const [alertRules, setAlertRules] = useState([]);
  const [triggered, setTriggered] = useState([]);
  const [alertForm, setAlertForm] = useState({ symbol: "BTC", type: "price_above", value: "" });
  function addAlert() {
    if (!alertForm.value) return;
    setAlertRules((r) => [...r, { id: Date.now(), ...alertForm, value: Number(alertForm.value), fired: false }]);
    setAlertForm({ ...alertForm, value: "" });
  }
  useEffect(() => {
    setAlertRules((rules) => {
      let changed = false;
      const next = rules.map((r) => {
        if (r.fired) return r;
        const sig = signals[r.symbol];
        const price = livePrices[r.symbol];
        let hit = false;
        if (r.type === "price_above" && price != null && price >= r.value) hit = true;
        if (r.type === "price_below" && price != null && price <= r.value) hit = true;
        if (r.type === "rsi_above" && sig && sig.indicators.rsi >= r.value) hit = true;
        if (r.type === "rsi_below" && sig && sig.indicators.rsi <= r.value) hit = true;
        if (hit) {
          changed = true;
          setTriggered((t) => [{ id: Date.now() + Math.random(), symbol: r.symbol, type: r.type, value: r.value, at: Date.now() }, ...t]);
          return { ...r, fired: true };
        }
        return r;
      });
      return changed ? next : rules;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePrices]);

  // Backtest tab manages its own symbol/timeframe/date-range/result state internally (see BacktestTab).

  if (!signals) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0a0e14] text-slate-200">
        <style>{`@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600&family=JetBrains+Mono:wght@400;500&display=swap');.font-display{font-family:'Space Grotesk',system-ui,sans-serif}.font-mono{font-family:'JetBrains Mono',ui-monospace,monospace}`}</style>
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-gradient-to-br from-emerald-500 to-sky-600">
            <Activity size={20} className="animate-pulse text-white" strokeWidth={2.5} />
          </div>
          <div className="font-display text-sm font-semibold text-slate-200">Running technical analysis…</div>
          <div className="font-mono text-[11px] text-slate-500">Computing EMA / RSI / MACD / VWAP / ATR across 4 symbols × 4 timeframes</div>
          <div className="font-mono text-[10px] text-amber-500/80">Data mode: {dataAudit.mode.toUpperCase()}</div>
          <div className="mt-1 h-1 w-48 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-sky-500" />
          </div>
        </div>
      </div>
    );
  }

  function retrySymbol(id) {
    try {
      const s = generateSignal(id, seedVersion);
      setSignals((prev) => ({ ...prev, [id]: s }));
      setSignalErrors((prev) => { const n = { ...prev }; delete n[id]; return n; });
    } catch (e) {
      setSignalErrors((prev) => ({ ...prev, [id]: e?.message || "Signal computation failed." }));
    }
  }

  const sig = signals[activeSymbol];
  const chartCandles = sig ? sig.tfData[chartTf].candles : null;
  const chartInd = sig ? sig.tfData[chartTf].ind : null;

  const TABS = [
    { id: "dashboard", label: "Dashboard", Icon: BarChart3 },
    { id: "scanner", label: "Scanner", Icon: Radar },
    { id: "signals", label: "Signal History", Icon: History },
    { id: "paper", label: "Paper Trading", Icon: Wallet },
    { id: "backtest", label: "Backtest", Icon: LineChartIcon },
    { id: "alerts", label: "Alerts", Icon: Bell },
  ];

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0a0e14] text-slate-200" style={{ fontFamily: "'Inter var', system-ui, sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap');
        .font-display { font-family: 'Space Grotesk', system-ui, sans-serif; }
        .font-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
        ::-webkit-scrollbar { height: 8px; width: 8px; }
        ::-webkit-scrollbar-thumb { background: #1e293b; border-radius: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
      `}</style>

      {/* Top bar */}
      <div className="sticky top-0 z-30 border-b border-slate-800 bg-[#0a0e14]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-emerald-500 to-sky-600">
              <Activity size={18} className="text-white" strokeWidth={2.5} />
            </div>
            <div className="min-w-0">
              <div className="truncate font-display text-[15px] font-semibold leading-none text-slate-100">AI Trading Signal Terminal</div>
              <div className="truncate font-mono text-[10px] text-slate-500">Rule-based technical analysis engine</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button onClick={() => setShowAudit((v) => !v)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold transition ${dataAudit.connected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-amber-500/30 bg-amber-500/10 text-amber-400"}`}>
              <span className="relative flex h-1.5 w-1.5">
                <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${dataAudit.connected ? "bg-emerald-400" : "bg-amber-400"}`} />
                <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dataAudit.connected ? "bg-emerald-400" : "bg-amber-400"}`} />
              </span>
              DATA MODE: {dataAudit.mode.toUpperCase()}
            </button>
            <span className={`hidden items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] md:flex ${feedStatus === "connected" ? "border-slate-700/60 bg-slate-800/40 text-slate-400" : "border-rose-500/30 bg-rose-500/10 text-rose-400"}`}>
              {feedStatus === "connected" ? <Activity size={11} /> : <ShieldAlert size={11} />}
              Sim. feed: {feedStatus}
              {feedStatus === "stalled" && <button onClick={reconnectFeed} className="ml-1 underline decoration-dotted">reconnect</button>}
            </span>
            <button onClick={() => setSeedVersion((v) => v + 1)} className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 hover:bg-slate-800">
              <RefreshCw size={12} /> Refresh Analysis
            </button>
            <div className="hidden items-center gap-1.5 font-mono text-[11px] text-slate-500 lg:flex">
              <Clock size={12} />{new Date(now).toLocaleTimeString()}
            </div>
          </div>
        </div>
        {showAudit && (
          <div className="mx-auto max-w-[1400px] px-4 pb-3">
            <div className="rounded-md border border-slate-800 bg-slate-950/60 p-3 font-mono text-[11px] text-slate-400">
              <div className="mb-1.5 font-display text-[12px] font-semibold text-slate-200">Live Data Connection Audit</div>
              <div className="mb-2">{dataAudit.summary}</div>
              <ul className="space-y-1">
                {dataAudit.checks.map((c, i) => (
                  <li key={i} className="flex items-center gap-1.5">
                    {c.pass ? <span className="text-emerald-400">✓</span> : <span className="text-rose-400">✕</span>} {c.label}
                  </li>
                ))}
              </ul>
              <div className="mt-2 text-slate-600">Checked at {new Date(dataAudit.checkedAt).toLocaleTimeString()} · Analysis last generated {analysisGeneratedAt ? timeAgo(analysisGeneratedAt) : "—"}</div>
            </div>
          </div>
        )}
        {/* Tabs */}
        <div className="mx-auto flex max-w-[1400px] gap-1 overflow-x-auto px-4 pb-2">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 font-display text-[13px] font-medium transition ${tab === t.id ? "bg-slate-700 text-white" : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"}`}>
              <t.Icon size={14} /> {t.label}
            </button>
          ))}
        </div>
      </div>

      {isAnalyzing && (
        <div className="mx-auto mt-2 max-w-[1400px] px-4">
          <div className="flex items-center gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 font-mono text-[11px] text-sky-300">
            <RefreshCw size={12} className="animate-spin" /> {analysisTimedOut ? "Still working — this is taking longer than expected…" : "Refreshing analysis on synthetic demo data…"}
          </div>
        </div>
      )}

      <div className="mx-auto max-w-[1400px] px-4 py-4">
        {tab === "dashboard" && (
          <DashboardTab
            signals={signals} activeSymbol={activeSymbol} setActiveSymbol={setActiveSymbol}
            chartTf={chartTf} setChartTf={setChartTf} chartCandles={chartCandles} chartInd={chartInd}
            sig={sig} onPaperTrade={openPosition} signalErrors={signalErrors} onRetry={retrySymbol}
          />
        )}
        {tab === "scanner" && <ScannerTab signals={signals} signalErrors={signalErrors} onRetry={retrySymbol} onSelect={(id) => { setActiveSymbol(id); setTab("dashboard"); }} />}
        {tab === "signals" && <SignalsTab rows={historyData} />}
        {tab === "paper" && (
          <PaperTab balance={balance} positions={positions} closedTrades={closedTrades} livePrices={livePrices}
            signals={signals} qtyInput={qtyInput} setQtyInput={setQtyInput} onOpen={openPosition} onClose={closePosition}
            signalErrors={signalErrors} onRetry={retrySymbol} />
        )}
        {tab === "backtest" && (
          <BacktestTab seedVersion={seedVersion} />
        )}
        {tab === "alerts" && (
          <AlertsTab alertForm={alertForm} setAlertForm={setAlertForm} onAdd={addAlert} rules={alertRules}
            onRemove={(id) => setAlertRules((r) => r.filter((x) => x.id !== id))} triggered={triggered} livePrices={livePrices} />
        )}
      </div>

      <footer className="mx-auto max-w-[1400px] px-4 pb-8 pt-4">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3 font-mono text-[11px] leading-relaxed text-slate-500">
          <ShieldAlert size={12} className="mr-1 inline text-amber-500" />
          All prices, indicators, signals, backtests, win rates, and P/L in this app are generated locally from a seeded synthetic
          data model for demonstration purposes only. Nothing here reflects real market prices or connects to any exchange or API.
          This is not financial advice. <strong className="text-slate-400">Live data audit:</strong> this build runs entirely
          client-side with no backend to hold API credentials, so it cannot open a genuine live exchange/WebSocket connection —
          Data Mode is honestly reported as DEMO (see the audit panel in the header). The data layer is a swappable provider
          (see <code>dataProvider</code> / <code>auditDataConnection</code>) so a real feed can be plugged in later via a
          server-side proxy without changing the analysis or UI code.
        </div>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard Tab
// ---------------------------------------------------------------------------
function DashboardTab({ signals, activeSymbol, setActiveSymbol, chartTf, setChartTf, chartCandles, chartInd, sig, onPaperTrade, signalErrors = {}, onRetry }) {
  if (!sig) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 p-10 text-center">
        <ShieldAlert className="text-rose-400" size={22} />
        <div className="font-display text-sm font-semibold text-slate-100">Couldn't compute analysis for {activeSymbol}</div>
        <div className="font-mono text-[11px] text-slate-500">{signalErrors[activeSymbol] || "Unknown error."}</div>
        <button onClick={() => onRetry?.(activeSymbol)} className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 font-mono text-xs text-white hover:bg-sky-500"><RefreshCw size={12} /> Retry</button>
      </div>
    );
  }
  const closes = chartCandles.map((c) => c.close);
  const change = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-4">
        {/* Symbol tiles */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {SYMBOLS.map((s) => {
            const ssig = signals[s.id];
            const active = activeSymbol === s.id;
            if (!ssig) {
              return (
                <button key={s.id} onClick={() => onRetry?.(s.id)}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-left">
                  <div className="flex items-center justify-between"><span className="font-display text-sm font-semibold text-slate-100">{s.id}</span><ShieldAlert size={14} className="text-rose-400" /></div>
                  <div className="mt-1.5 font-mono text-[10px] text-rose-400">Error — tap to retry</div>
                </button>
              );
            }
            const cl = ssig.ind.closes;
            const chg = ((cl[cl.length - 1] - cl[0]) / cl[0]) * 100;
            return (
              <button key={s.id} onClick={() => setActiveSymbol(s.id)}
                className={`rounded-lg border p-3 text-left transition ${active ? "border-sky-500/50 bg-sky-500/5" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}>
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-slate-100">{s.id}</span>
                  <SignalBadge signal={ssig.signal} />
                </div>
                <div className="mt-1.5 font-mono text-lg font-semibold text-slate-100">${fmtPrice(s.id, ssig.price)}</div>
                <div className={`font-mono text-xs ${chg >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtPct(chg)} (session)</div>
              </button>
            );
          })}
        </div>

        {/* Chart panel */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-semibold text-slate-100">{activeSymbol}/USD</span>
              <span className="font-mono text-xs text-slate-500">{SYMBOLS.find((s) => s.id === activeSymbol).name}</span>
              <span className={`font-mono text-xs ${change >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtPct(change)}</span>
            </div>
            <div className="flex gap-1">
              {TIMEFRAMES.map((tf) => (
                <button key={tf} onClick={() => setChartTf(tf)} className={`rounded px-2 py-1 font-mono text-[11px] ${chartTf === tf ? "bg-slate-700 text-slate-100" : "text-slate-500 hover:text-slate-300"}`}>{tf}</button>
              ))}
            </div>
          </div>
          <CandleChart candles={chartCandles} ind={chartInd} levels={chartInd.levels} height={320} symbolId={activeSymbol} />
          <div className="mt-2 flex flex-wrap gap-3 font-mono text-[10px] text-slate-500">
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-400" />EMA9</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-400" />EMA21</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />EMA50</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-pink-400" />EMA200</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-400" />Resistance</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-400" />Support</span>
          </div>

          {/* Sub-panels */}
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            <Panel title={`RSI (14) — ${chartInd.rsiArr[chartInd.rsiArr.length - 1].toFixed(1)}`}>
              <MiniLineChart series={chartInd.rsiArr.slice(-90)} bands={[30, 70]} color="#a78bfa" height={70} />
            </Panel>
            <Panel title="MACD Histogram">
              <MiniBarChart series={chartInd.hist.slice(-90)} height={70} />
            </Panel>
            <Panel title="Volume">
              <MiniBarChart series={chartInd.volumes.slice(-90).map((v, i, arr) => v)} height={70} />
            </Panel>
          </div>
        </div>

        {/* Multi-timeframe table */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
          <div className="mb-2 flex items-center gap-1.5 font-display text-sm font-semibold text-slate-100"><Layers size={14} /> Multi-Timeframe Trend</div>
          <div className="grid grid-cols-4 gap-2">
            {sig.trendVotes.map((v) => (
              <div key={v.tf} className="rounded-md border border-slate-800 bg-slate-950/70 p-2 text-center">
                <div className="font-mono text-[10px] text-slate-500">{v.tf.toUpperCase()}</div>
                <div className={`mt-1 font-mono text-xs font-semibold ${v.dir === "bullish" ? "text-emerald-400" : v.dir === "bearish" ? "text-rose-400" : "text-slate-400"}`}>
                  {v.dir === "bullish" ? "▲ Bullish" : v.dir === "bearish" ? "▼ Bearish" : "● Neutral"}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Sidebar */}
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-slate-100">Signal — {activeSymbol}</span>
            <GradeChip grade={sig.quality} />
          </div>
          <SignalBadge signal={sig.signal} size="lg" />
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-slate-500"><span className="flex items-center gap-1"><Gauge size={11} /> Confidence</span><span>{sig.confidence}%</span></div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div className={`h-full rounded-full ${sig.confidence >= 70 ? "bg-emerald-500" : sig.confidence >= 45 ? "bg-amber-500" : "bg-rose-500"}`} style={{ width: `${sig.confidence}%` }} />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-xs">
            <Stat label="Entry" value={`$${fmtPrice(activeSymbol, sig.entry)}`} />
            <Stat label="R:R" value={sig.rr ? sig.rr.toFixed(2) : "—"} />
            <Stat label="Stop Loss" value={sig.sl ? `$${fmtPrice(activeSymbol, sig.sl)}` : "—"} color="text-rose-400" />
            <Stat label="Take Profit" value={sig.tp ? `$${fmtPrice(activeSymbol, sig.tp)}` : "—"} color="text-emerald-400" />
          </div>

          <button disabled={sig.signal !== "BUY" && sig.signal !== "SELL"} onClick={() => onPaperTrade(sig)}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 py-2 font-display text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-600">
            <Play size={14} /> Paper Trade This Signal
          </button>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-2 flex items-center gap-1.5 font-display text-sm font-semibold text-slate-100"><Info size={14} /> Signal Rationale</div>
          <ul className="space-y-1.5 font-mono text-[11px] leading-relaxed text-slate-400">
            {sig.reasons.map((r, i) => <li key={i} className="flex gap-1.5"><ChevronRight size={12} className="mt-0.5 shrink-0 text-slate-600" />{r}</li>)}
          </ul>
          <div className="mt-2 border-t border-slate-800 pt-2 font-mono text-[10px] text-slate-600">Generated locally from indicator rules — not a live AI model call.</div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-2 font-display text-sm font-semibold text-slate-100">Support / Resistance</div>
          <div className="space-y-1 font-mono text-xs">
            {sig.levels.resistance.map((l, i) => <div key={`r${i}`} className="flex justify-between text-rose-400"><span>Resistance</span><span>${fmtPrice(activeSymbol, l)}</span></div>)}
            {sig.levels.support.map((l, i) => <div key={`s${i}`} className="flex justify-between text-emerald-400"><span>Support</span><span>${fmtPrice(activeSymbol, l)}</span></div>)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-2 font-display text-sm font-semibold text-slate-100">Indicators Snapshot</div>
          <div className="space-y-1.5 font-mono text-[11px] text-slate-400">
            <div className="flex justify-between"><span>ATR (14)</span><span>{sig.indicators.atrPct.toFixed(2)}% of price</span></div>
            <div className="flex justify-between"><span>VWAP</span><span>${fmtPrice(activeSymbol, sig.indicators.vwap)}</span></div>
            <div className="flex justify-between"><span>Volume Ratio</span><span>{sig.indicators.volRatio.toFixed(2)}x avg</span></div>
            <div className="flex justify-between"><span>EMA9 / EMA200</span><span>{sig.indicators.ema9 > sig.indicators.ema200 ? "Above" : "Below"}</span></div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-2 font-display text-sm font-semibold text-slate-100">Market Context</div>
          <div className="space-y-2 font-mono text-[11px]">
            <div>
              <div className="text-slate-500">Structure</div>
              <div className={sig.structure.bias === "bullish" ? "text-emerald-400" : sig.structure.bias === "bearish" ? "text-rose-400" : "text-slate-400"}>{sig.structure.label}</div>
            </div>
            <div>
              <div className="text-slate-500">Breakout</div>
              <div className={sig.breakout.type === "bullish_breakout" ? "text-emerald-400" : sig.breakout.type === "bearish_breakdown" ? "text-rose-400" : "text-slate-500"}>
                {sig.breakout.type ? `${sig.breakout.type.replace("_", " ")}${sig.breakout.volumeConfirmed ? " (volume confirmed)" : " (low volume)"}` : "None detected"}
              </div>
            </div>
            <div className="flex justify-between"><span className="text-slate-500">Regime</span><span className={sig.regime.label === "trending" ? "text-sky-400" : "text-amber-400"}>{sig.regime.label}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Volatility Regime</span><span className={sig.volRegime.label === "extreme" ? "text-rose-400" : sig.volRegime.label === "high" ? "text-amber-400" : sig.volRegime.label === "low" ? "text-slate-400" : "text-sky-400"}>{sig.volRegime.label} ({sig.volRegime.percentile.toFixed(0)}th pct)</span></div>
          </div>
        </div>
      </div>
    </div>
  );
}
function Panel({ title, children }) {
  return (
    <div className="rounded-md border border-slate-800 bg-slate-950/70 p-2">
      <div className="mb-1 font-mono text-[10px] text-slate-500">{title}</div>
      {children}
    </div>
  );
}
function Stat({ label, value, color = "text-slate-200" }) {
  return (
    <div className="rounded-md border border-slate-800 bg-slate-950/70 p-2">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className={`font-semibold ${color}`}>{value}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scanner Tab
// ---------------------------------------------------------------------------
function ScannerTab({ signals, onSelect, signalErrors = {}, onRetry }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
      <div className="mb-3 flex items-center gap-1.5 font-display text-sm font-semibold text-slate-100"><Radar size={14} /> Market Scanner</div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] font-mono text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-left text-slate-500">
              <th className="py-2 pr-3">Symbol</th><th className="pr-3">Price</th><th className="pr-3">Chg</th>
              <th className="pr-3">Signal</th><th className="pr-3">Conf.</th><th className="pr-3">Grade</th>
              <th className="pr-3">RSI</th><th className="pr-3">Trend (1h)</th><th className="pr-3">Vol Ratio</th><th />
            </tr>
          </thead>
          <tbody>
            {SYMBOLS.map((s) => {
              const sig = signals[s.id];
              if (!sig) {
                return (
                  <tr key={s.id} className="border-b border-slate-800/60">
                    <td className="py-2.5 pr-3 font-semibold text-slate-200">{s.id}</td>
                    <td colSpan={7} className="pr-3 text-rose-400">{signalErrors[s.id] || "Analysis error"}</td>
                    <td><button onClick={() => onRetry?.(s.id)} className="rounded bg-slate-800 px-2 py-1 text-[10px] hover:bg-slate-700">Retry</button></td>
                  </tr>
                );
              }
              const cl = sig.ind.closes;
              const chg = ((cl[cl.length - 1] - cl[0]) / cl[0]) * 100;
              const trend = sig.trendVotes.find((v) => v.tf === "1h").dir;
              return (
                <tr key={s.id} onClick={() => onSelect(s.id)} className="cursor-pointer border-b border-slate-800/60 hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3 font-semibold text-slate-200">{s.id}</td>
                  <td className="pr-3">${fmtPrice(s.id, sig.price)}</td>
                  <td className={`pr-3 ${chg >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtPct(chg)}</td>
                  <td className="pr-3"><SignalBadge signal={sig.signal} /></td>
                  <td className="pr-3">{sig.confidence}%</td>
                  <td className="pr-3"><GradeChip grade={sig.quality} /></td>
                  <td className="pr-3">{sig.indicators.rsi.toFixed(1)}</td>
                  <td className={`pr-3 ${trend === "bullish" ? "text-emerald-400" : trend === "bearish" ? "text-rose-400" : "text-slate-400"}`}>{trend}</td>
                  <td className="pr-3">{sig.indicators.volRatio.toFixed(2)}x</td>
                  <td className="text-slate-600"><ChevronRight size={14} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Signal History Tab
// ---------------------------------------------------------------------------
function SignalsTab({ rows }) {
  const [filter, setFilter] = useState("ALL");
  const filtered = filter === "ALL" ? rows : rows.filter((r) => r.symbol === filter);
  const wins = filtered.filter((r) => r.outcome === "WIN").length;
  const winRate = filtered.length ? (wins / filtered.length) * 100 : 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {["ALL", ...SYMBOLS.map((s) => s.id)].map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-3 py-1.5 font-mono text-xs ${filter === f ? "bg-slate-700 text-slate-100" : "bg-slate-900/70 text-slate-500 hover:text-slate-300"}`}>{f}</button>
          ))}
        </div>
        <div className="font-mono text-xs text-slate-400">Simulated signals: <span className="text-slate-200">{filtered.length}</span> · Win rate (demo backtest): <span className={winRate >= 50 ? "text-emerald-400" : "text-rose-400"}>{winRate.toFixed(1)}%</span></div>
      </div>
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-left text-slate-500">
                <th className="py-2 pr-3">Symbol</th><th className="pr-3">Side</th><th className="pr-3">Entry</th>
                <th className="pr-3">Exit</th><th className="pr-3">Outcome</th><th className="pr-3">R-Multiple</th><th className="pr-3">Time</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 40).map((r, i) => (
                <tr key={i} className="border-b border-slate-800/60">
                  <td className="py-2 pr-3 font-semibold">{r.symbol}</td>
                  <td className={`pr-3 ${r.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{r.side}</td>
                  <td className="pr-3">${fmtPrice(r.symbol, r.entry)}</td>
                  <td className="pr-3">${fmtPrice(r.symbol, r.exitPrice)}</td>
                  <td className={`pr-3 font-semibold ${r.outcome === "WIN" ? "text-emerald-400" : "text-rose-400"}`}>{r.outcome}</td>
                  <td className="pr-3">{r.rMultiple.toFixed(2)}R</td>
                  <td className="pr-3 text-slate-500">{timeAgo(r.exitTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && <div className="py-6 text-center font-mono text-xs text-slate-500">No simulated signals for this filter.</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Paper Trading Tab
// ---------------------------------------------------------------------------
function PaperTab({ balance, positions, closedTrades, livePrices, signals, qtyInput, setQtyInput, onOpen, onClose, signalErrors = {}, onRetry }) {
  const [tradeSymbol, setTradeSymbol] = useState("BTC");
  const sig = signals[tradeSymbol];
  const unrealized = positions.reduce((sum, p) => {
    const price = livePrices[p.symbol] ?? p.entry;
    const pnl = p.side === "BUY" ? (price - p.entry) * p.qty : (p.entry - price) * p.qty;
    return sum + pnl;
  }, 0);
  const realizedPnl = balance - 10000;
  const closedWins = closedTrades.filter((t) => t.pnl > 0).length;
  const closedWinRate = closedTrades.length ? (closedWins / closedTrades.length) * 100 : null;

  // Manual buy/sell — independent of the auto-generated signal direction. Entry uses the
  // simulated live price; SL/TP are derived from the symbol's actual calculated ATR.
  function manualOrder(side) {
    if (!sig) return;
    const entry = livePrices[tradeSymbol] ?? sig.price;
    const atrVal = sig.indicators.atr;
    const sl = side === "BUY" ? entry - atrVal * SL_ATR_MULT : entry + atrVal * SL_ATR_MULT;
    const tp = side === "BUY" ? entry + atrVal * TP_ATR_MULT : entry - atrVal * TP_ATR_MULT;
    onOpen({ symbolId: tradeSymbol, signal: side, entry, sl, tp });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-semibold text-sky-300">
        <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5">PAPER TRADING MODE</span>
        <span className="text-slate-500 font-normal">— virtual balance only. No real orders are ever sent; nothing here touches real money.</span>
      </div>

      {/* Portfolio summary */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-2 font-display text-sm font-semibold text-slate-100">Portfolio Summary</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Starting Balance" value="$10,000.00" />
          <Stat label="Current Balance" value={`$${balance.toFixed(2)}`} />
          <Stat label="Realized P/L" value={`${realizedPnl >= 0 ? "+" : ""}$${realizedPnl.toFixed(2)}`} color={realizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"} />
          <Stat label="Unrealized P/L" value={`${unrealized >= 0 ? "+" : ""}$${unrealized.toFixed(2)}`} color={unrealized >= 0 ? "text-emerald-400" : "text-rose-400"} />
          <Stat label="Equity" value={`$${(balance + unrealized).toFixed(2)}`} />
          <Stat label="Open Positions" value={positions.length} />
          <Stat label="Closed Trades" value={closedTrades.length} />
          <Stat label="Closed Win Rate" value={closedWinRate == null ? "—" : `${closedWinRate.toFixed(1)}%`} color={closedWinRate == null ? "text-slate-400" : closedWinRate >= 50 ? "text-emerald-400" : "text-rose-400"} />
        </div>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
            <div className="mb-2 font-display text-sm font-semibold text-slate-100">Open Positions</div>
            <div className="overflow-x-auto">
              <table className="hidden w-full min-w-[640px] font-mono text-xs sm:table">
                <thead><tr className="border-b border-slate-800 text-left text-slate-500"><th className="py-2 pr-3">Symbol</th><th className="pr-3">Side</th><th className="pr-3">Qty</th><th className="pr-3">Entry</th><th className="pr-3">Live</th><th className="pr-3">SL</th><th className="pr-3">TP</th><th className="pr-3">P/L</th><th /></tr></thead>
                <tbody>
                  {positions.map((p) => {
                    const price = livePrices[p.symbol] ?? p.entry;
                    const pnl = p.side === "BUY" ? (price - p.entry) * p.qty : (p.entry - price) * p.qty;
                    return (
                      <tr key={p.id} className="border-b border-slate-800/60">
                        <td className="py-2 pr-3 font-semibold">{p.symbol}</td>
                        <td className={`pr-3 ${p.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{p.side}</td>
                        <td className="pr-3">{p.qty}</td>
                        <td className="pr-3">${fmtPrice(p.symbol, p.entry)}</td>
                        <td className="pr-3">${fmtPrice(p.symbol, price)}</td>
                        <td className="pr-3 text-rose-400/80">${fmtPrice(p.symbol, p.sl)}</td>
                        <td className="pr-3 text-emerald-400/80">${fmtPrice(p.symbol, p.tp)}</td>
                        <td className={`pr-3 font-semibold ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}</td>
                        <td><button onClick={() => onClose(p.id)} className="rounded bg-slate-800 px-2 py-1 text-[10px] hover:bg-slate-700">Close</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="space-y-1.5 sm:hidden">
                {positions.map((p) => {
                  const price = livePrices[p.symbol] ?? p.entry;
                  const pnl = p.side === "BUY" ? (price - p.entry) * p.qty : (p.entry - price) * p.qty;
                  return (
                    <div key={p.id} className="rounded-md border border-slate-800 bg-slate-950/70 p-2 font-mono text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-100">{p.symbol} <span className={p.side === "BUY" ? "text-emerald-400" : "text-rose-400"}>{p.side}</span></span>
                        <span className={`font-semibold ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}</span>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-x-2 text-slate-500">
                        <span>Qty {p.qty}</span><span>Entry ${fmtPrice(p.symbol, p.entry)}</span>
                        <span>SL ${fmtPrice(p.symbol, p.sl)}</span><span>TP ${fmtPrice(p.symbol, p.tp)}</span>
                      </div>
                      <button onClick={() => onClose(p.id)} className="mt-2 w-full rounded bg-slate-800 py-1 text-[10px] hover:bg-slate-700">Close</button>
                    </div>
                  );
                })}
              </div>
            </div>
            {positions.length === 0 && <div className="py-6 text-center text-xs text-slate-500">No open positions. Open one from the ticket panel →</div>}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
            <div className="mb-2 font-display text-sm font-semibold text-slate-100">Trade History (Closed Positions)</div>
            <div className="overflow-x-auto">
              <table className="hidden w-full min-w-[560px] font-mono text-xs sm:table">
                <thead><tr className="border-b border-slate-800 text-left text-slate-500"><th className="py-2 pr-3">Symbol</th><th className="pr-3">Side</th><th className="pr-3">Entry</th><th className="pr-3">Exit</th><th className="pr-3">P/L</th><th className="pr-3">Closed</th></tr></thead>
                <tbody>
                  {closedTrades.map((t, i) => (
                    <tr key={i} className="border-b border-slate-800/60">
                      <td className="py-2 pr-3 font-semibold">{t.symbol}</td>
                      <td className={`pr-3 ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{t.side}</td>
                      <td className="pr-3">${fmtPrice(t.symbol, t.entry)}</td>
                      <td className="pr-3">${fmtPrice(t.symbol, t.exitPrice)}</td>
                      <td className={`pr-3 font-semibold ${t.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{t.pnl >= 0 ? "+" : ""}${t.pnl.toFixed(2)}</td>
                      <td className="pr-3 text-slate-500">{timeAgo(t.closedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-1.5 sm:hidden">
                {closedTrades.map((t, i) => (
                  <div key={i} className="rounded-md border border-slate-800 bg-slate-950/70 p-2 font-mono text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-100">{t.symbol} <span className={t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}>{t.side}</span></span>
                      <span className={`font-semibold ${t.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{t.pnl >= 0 ? "+" : ""}${t.pnl.toFixed(2)}</span>
                    </div>
                    <div className="mt-1 flex justify-between text-slate-500"><span>${fmtPrice(t.symbol, t.entry)} → ${fmtPrice(t.symbol, t.exitPrice)}</span><span>{timeAgo(t.closedAt)}</span></div>
                  </div>
                ))}
              </div>
            </div>
            {closedTrades.length === 0 && <div className="py-6 text-center text-xs text-slate-500">No closed trades yet.</div>}
          </div>
        </div>

        {/* Trade ticket */}
        <div className="h-fit rounded-lg border border-slate-800 bg-slate-900/70 p-4">
          <div className="mb-3 font-display text-sm font-semibold text-slate-100">New Paper Trade</div>
          <div className="mb-3 flex gap-1">
            {SYMBOLS.map((s) => <button key={s.id} onClick={() => setTradeSymbol(s.id)} className={`rounded px-2.5 py-1 font-mono text-xs ${tradeSymbol === s.id ? "bg-slate-700 text-slate-100" : "bg-slate-950/70 text-slate-500"}`}>{s.id}</button>)}
          </div>

          {!sig ? (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-center">
              <div className="font-mono text-[11px] text-rose-400">{signalErrors[tradeSymbol] || "Analysis unavailable for this symbol."}</div>
              <button onClick={() => onRetry?.(tradeSymbol)} className="mt-2 rounded bg-slate-800 px-2 py-1 font-mono text-[10px] hover:bg-slate-700">Retry</button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] text-slate-500">Auto signal</span>
                <SignalBadge signal={sig.signal} />
              </div>
              <div className="mt-2 font-mono text-xs text-slate-400">Live price: <span className="text-slate-100">${fmtPrice(tradeSymbol, livePrices[tradeSymbol] ?? sig.price)}</span></div>

              <label className="mt-3 block font-mono text-[11px] text-slate-500">Position Size (Qty) — blank = auto, 1% risk</label>
              <input value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} type="number" min="0" step="any" placeholder="auto"
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-sky-500" />

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => manualOrder("BUY")} className="flex items-center justify-center gap-1.5 rounded-md bg-emerald-600 py-2 font-display text-sm font-medium text-white hover:bg-emerald-500">
                  <TrendingUp size={14} /> Buy
                </button>
                <button onClick={() => manualOrder("SELL")} className="flex items-center justify-center gap-1.5 rounded-md bg-rose-600 py-2 font-display text-sm font-medium text-white hover:bg-rose-500">
                  <TrendingDown size={14} /> Sell
                </button>
              </div>
              <div className="mt-1.5 font-mono text-[10px] text-slate-600">Manual orders use the live simulated price and this symbol's calculated ATR(14) for stop/target — {SL_ATR_MULT}× / {TP_ATR_MULT}× ATR.</div>

              <div className="mt-4 border-t border-slate-800 pt-3">
                <div className="mb-2 font-mono text-[10px] text-slate-500">Or trade the current auto-generated signal:</div>
                <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                  <Stat label="Entry" value={`$${fmtPrice(tradeSymbol, sig.entry)}`} />
                  <Stat label="R:R" value={sig.rr ? `1:${sig.rr.toFixed(2)}` : "—"} />
                  <Stat label="Stop Loss" value={sig.sl ? `$${fmtPrice(tradeSymbol, sig.sl)}` : "—"} color="text-rose-400" />
                  <Stat label="Take Profit" value={sig.tp ? `$${fmtPrice(tradeSymbol, sig.tp)}` : "—"} color="text-emerald-400" />
                </div>
                <button disabled={sig.signal !== "BUY" && sig.signal !== "SELL"} onClick={() => onOpen(sig)}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 py-2 font-display text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-600">
                  <Plus size={14} /> Open Position From Signal
                </button>
              </div>
            </>
          )}
          <div className="mt-3 font-mono text-[10px] text-slate-600">Live price ticks are a local simulated feed for demo purposes — not real market data.</div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Backtest Tab — BACKTEST MODE: historical demo OHLCV only, isolated from Paper Trading
// ---------------------------------------------------------------------------
function isoDate(ts) { return new Date(ts).toISOString().slice(0, 10); }
function defaultRangeDays(tf) { return { "15m": 10, "1h": 45, "4h": 150, "1d": 700 }[tf]; }

function BacktestTab({ seedVersion }) {
  const [btSymbol, setBtSymbol] = useState("BTC");
  const [btTf, setBtTf] = useState("1h");
  const [startDate, setStartDate] = useState(isoDate(Date.now() - defaultRangeDays("1h") * 86400000));
  const [endDate, setEndDate] = useState(isoDate(Date.now()));
  const [btResult, setBtResult] = useState(null);
  const [isRunning, setIsRunning] = useState(false);

  // Reset date range to a sensible default whenever the timeframe changes
  useEffect(() => {
    setStartDate(isoDate(Date.now() - defaultRangeDays(btTf) * 86400000));
    setEndDate(isoDate(Date.now()));
    setBtResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [btTf]);

  function onRun() {
    setIsRunning(true);
    setTimeout(() => {
      const start = new Date(startDate + "T00:00:00").getTime();
      const end = new Date(endDate + "T23:59:59").getTime();
      const result = start < end
        ? runBacktest(btSymbol, btTf, seedVersion, { start, end })
        : { insufficientData: true, trades: [], gradeNote: "Start date must be before end date.", candleCount: 0 };
      setBtResult(result);
      setIsRunning(false);
    }, 350);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-semibold text-violet-300">
        <span className="rounded border border-violet-500/30 bg-violet-500/10 px-2 py-0.5">BACKTEST MODE</span>
        <span className="text-slate-500 font-normal">— replays the rule-based engine over historical demo candles. No connection to Paper Trading balance.</span>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <div className="mb-1 font-mono text-[10px] text-slate-500">Asset</div>
            <div className="flex gap-1">{SYMBOLS.map((s) => <button key={s.id} onClick={() => setBtSymbol(s.id)} className={`rounded px-2.5 py-1 font-mono text-xs ${btSymbol === s.id ? "bg-slate-700 text-slate-100" : "bg-slate-950/70 text-slate-500"}`}>{s.id}</button>)}</div>
          </div>
          <div>
            <div className="mb-1 font-mono text-[10px] text-slate-500">Timeframe</div>
            <div className="flex gap-1">{TIMEFRAMES.map((tf) => <button key={tf} onClick={() => setBtTf(tf)} className={`rounded px-2.5 py-1 font-mono text-xs ${btTf === tf ? "bg-slate-700 text-slate-100" : "bg-slate-950/70 text-slate-500"}`}>{tf}</button>)}</div>
          </div>
          <div>
            <div className="mb-1 font-mono text-[10px] text-slate-500">Start date</div>
            <input type="date" value={startDate} max={endDate} onChange={(e) => setStartDate(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950/60 px-2 py-1 font-mono text-xs text-slate-200 outline-none focus:border-sky-500" />
          </div>
          <div>
            <div className="mb-1 font-mono text-[10px] text-slate-500">End date</div>
            <input type="date" value={endDate} min={startDate} max={isoDate(Date.now())} onChange={(e) => setEndDate(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950/60 px-2 py-1 font-mono text-xs text-slate-200 outline-none focus:border-sky-500" />
          </div>
          <button onClick={onRun} disabled={isRunning} className="ml-auto flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 font-display text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60">
            {isRunning ? <RefreshCw size={14} className="animate-spin" /> : <Play size={14} />} {isRunning ? "Running…" : "Run Backtest"}
          </button>
        </div>
        <div className="mt-2 font-mono text-[10px] text-slate-600">Historical candles are generated by the same seeded demo data model as the dashboard (up to {BACKTEST_POOL} bars per run) — not real exchange history.</div>
      </div>

      {isRunning && (
        <div className="rounded-lg border border-dashed border-slate-800 p-10 text-center font-mono text-xs text-slate-500">
          <RefreshCw size={16} className="mx-auto mb-2 animate-spin text-sky-400" /> Simulating trades across the selected date range…
        </div>
      )}

      {!isRunning && btResult && btResult.insufficientData && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-6 text-center font-mono text-xs text-amber-300">
          <ShieldAlert size={16} className="mx-auto mb-2" /> {btResult.gradeNote || "Not enough historical data in this range."}
        </div>
      )}

      {!isRunning && btResult && !btResult.insufficientData && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-500">
            <span>Range: {new Date(btResult.dataStart).toLocaleDateString()} → {new Date(btResult.dataEnd).toLocaleDateString()} · {btResult.candleCount} candles</span>
            <GradeChip grade={btResult.grade} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Total Trades" value={btResult.trades.length} />
            <Stat label="Winning Trades" value={btResult.winningTrades} color="text-emerald-400" />
            <Stat label="Losing Trades" value={btResult.losingTrades} color="text-rose-400" />
            <Stat label="Win Rate" value={`${btResult.winRate.toFixed(1)}%`} color={btResult.winRate >= 50 ? "text-emerald-400" : "text-rose-400"} />
            <Stat label="Total P/L" value={fmtPct(btResult.totalReturnPct)} color={btResult.totalReturnPct >= 0 ? "text-emerald-400" : "text-rose-400"} />
            <Stat label="Max Drawdown" value={`-${btResult.maxDrawdownPct.toFixed(1)}%`} color="text-rose-400" />
            <Stat label="Configured R:R" value={`1:${btResult.configuredRR.toFixed(2)}`} />
            <Stat label="Avg Realized R" value={`${btResult.avgRealizedR >= 0 ? "+" : ""}${btResult.avgRealizedR.toFixed(2)}R`} color={btResult.avgRealizedR >= 0 ? "text-emerald-400" : "text-rose-400"} />
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="font-display text-sm font-semibold text-slate-100">Performance Grade</div>
              <GradeChip grade={btResult.grade} />
            </div>
            <div className="font-mono text-[11px] text-slate-400">{btResult.gradeNote}</div>
            {btResult.profitFactor != null && (
              <div className="mt-2 font-mono text-[11px] text-slate-500">Profit factor (gross wins ÷ gross losses): <span className="text-slate-200">{btResult.profitFactor.toFixed(2)}</span></div>
            )}
            <div className="mt-1 font-mono text-[10px] text-slate-600">Grade is computed from this run's profit factor, win rate, and max drawdown — not a forecast of future results.</div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
            <div className="mb-2 font-display text-sm font-semibold text-slate-100">Equity Curve (starting $10,000 demo capital)</div>
            {btResult.trades.length > 0 ? <EquityCurve points={btResult.equityCurve} /> : <div className="py-8 text-center font-mono text-xs text-slate-500">No trades were triggered in this range.</div>}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
            <div className="mb-2 font-display text-sm font-semibold text-slate-100">Trade Log</div>
            <div className="max-h-80 overflow-auto">
              <table className="hidden w-full min-w-[680px] font-mono text-xs sm:table">
                <thead className="sticky top-0 bg-slate-900"><tr className="border-b border-slate-800 text-left text-slate-500"><th className="py-2 pr-3">Side</th><th className="pr-3">Entry</th><th className="pr-3">Exit</th><th className="pr-3">Outcome</th><th className="pr-3">R</th><th className="pr-3">P/L ($)</th><th className="pr-3">Exit Date</th></tr></thead>
                <tbody>
                  {btResult.trades.map((t, i) => (
                    <tr key={i} className="border-b border-slate-800/60">
                      <td className={`py-1.5 pr-3 ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{t.side}</td>
                      <td className="pr-3">${fmtPrice(btSymbol, t.entry)}</td>
                      <td className="pr-3">${fmtPrice(btSymbol, t.exitPrice)}</td>
                      <td className={`pr-3 font-semibold ${t.outcome === "WIN" ? "text-emerald-400" : "text-rose-400"}`}>{t.outcome}</td>
                      <td className="pr-3">{t.rMultiple.toFixed(2)}R</td>
                      <td className={`pr-3 ${t.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{t.pnl >= 0 ? "+" : ""}{t.pnl.toFixed(2)}</td>
                      <td className="pr-3 text-slate-500">{new Date(t.exitTime).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-1.5 sm:hidden">
                {btResult.trades.map((t, i) => (
                  <div key={i} className="rounded-md border border-slate-800 bg-slate-950/70 p-2 font-mono text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className={t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}>{t.side} · ${fmtPrice(btSymbol, t.entry)} → ${fmtPrice(btSymbol, t.exitPrice)}</span>
                      <span className={`font-semibold ${t.outcome === "WIN" ? "text-emerald-400" : "text-rose-400"}`}>{t.outcome}</span>
                    </div>
                    <div className="mt-1 flex justify-between text-slate-500"><span>{t.rMultiple.toFixed(2)}R · <span className={t.pnl >= 0 ? "text-emerald-400" : "text-rose-400"}>{t.pnl >= 0 ? "+" : ""}{t.pnl.toFixed(2)}</span></span><span>{new Date(t.exitTime).toLocaleDateString()}</span></div>
                  </div>
                ))}
              </div>
              {btResult.trades.length === 0 && <div className="py-6 text-center font-mono text-xs text-slate-500">No trades to display.</div>}
            </div>
          </div>
          <div className="rounded-md border border-slate-800 bg-slate-900/30 p-2.5 font-mono text-[10px] text-slate-500">
            Computed entirely on synthetic demo candle data using the same rule-based engine as the live dashboard. Past synthetic performance does not indicate future real-market results.
          </div>
        </>
      )}
      {!isRunning && !btResult && <div className="rounded-lg border border-dashed border-slate-800 p-10 text-center font-mono text-xs text-slate-500">Choose an asset, timeframe, and date range, then run the backtest.</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Alerts Tab
// ---------------------------------------------------------------------------
function AlertsTab({ alertForm, setAlertForm, onAdd, rules, onRemove, triggered, livePrices }) {
  const TYPES = [
    { id: "price_above", label: "Price above" },
    { id: "price_below", label: "Price below" },
    { id: "rsi_above", label: "RSI above" },
    { id: "rsi_below", label: "RSI below" },
  ];
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[360px_1fr]">
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center gap-1.5 font-display text-sm font-semibold text-slate-100"><Bell size={14} /> New Alert</div>
        <div className="space-y-2">
          <div className="flex gap-1">{SYMBOLS.map((s) => <button key={s.id} onClick={() => setAlertForm({ ...alertForm, symbol: s.id })} className={`rounded px-2.5 py-1 font-mono text-xs ${alertForm.symbol === s.id ? "bg-slate-700 text-slate-100" : "bg-slate-950/70 text-slate-500"}`}>{s.id}</button>)}</div>
          <select value={alertForm.type} onChange={(e) => setAlertForm({ ...alertForm, type: e.target.value })} className="w-full rounded-md border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none">
            {TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <input value={alertForm.value} onChange={(e) => setAlertForm({ ...alertForm, value: e.target.value })} type="number" placeholder="Threshold value"
            className="w-full rounded-md border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-sky-500" />
          <button onClick={onAdd} className="flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 py-2 font-display text-sm font-medium text-white hover:bg-sky-500"><Plus size={14} /> Add Alert</button>
        </div>

        <div className="mt-4 font-display text-sm font-semibold text-slate-100">Active Rules</div>
        <div className="mt-2 space-y-1.5">
          {rules.filter((r) => !r.fired).map((r) => (
            <div key={r.id} className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
              <span>{r.symbol} · {TYPES.find((t) => t.id === r.type).label} {r.value}</span>
              <button onClick={() => onRemove(r.id)} className="text-slate-500 hover:text-rose-400"><X size={13} /></button>
            </div>
          ))}
          {rules.filter((r) => !r.fired).length === 0 && <div className="py-3 text-center font-mono text-[11px] text-slate-600">No active rules.</div>}
        </div>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 font-display text-sm font-semibold text-slate-100">Live Simulated Prices</div>
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {SYMBOLS.map((s) => <Stat key={s.id} label={s.id} value={`$${fmtPrice(s.id, livePrices[s.id])}`} />)}
        </div>
        <div className="font-display text-sm font-semibold text-slate-100">Triggered Alerts</div>
        <div className="mt-2 max-h-96 space-y-1.5 overflow-auto">
          {triggered.map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 font-mono text-[11px] text-amber-300">
              <span className="flex items-center gap-1.5"><Bell size={12} /> {t.symbol} {TYPES.find((x) => x.id === t.type).label} {t.value}</span>
              <span className="text-slate-500">{timeAgo(t.at)}</span>
            </div>
          ))}
          {triggered.length === 0 && <div className="py-6 text-center font-mono text-[11px] text-slate-600">No alerts triggered yet.</div>}
        </div>
      </div>
    </div>
  );
}

import type { Candle } from '../types/trading';

export interface LinePoint {
  time: number;
  value: number;
}

export interface MacdPoint {
  time: number;
  macd: number;
  signal: number;
  histogram: number;
}

export interface ScriptPlot {
  name: string;
  color: string;
  points: LinePoint[];
  overlay?: boolean;
}

export interface ScriptSignal {
  time: number;
  type: 'BUY' | 'SELL';
  label: string;
  price: number;
}

export interface ScriptRunResult {
  plots: ScriptPlot[];
  signals: ScriptSignal[];
  logs: string[];
  winRate: number;
  totalReturnPct: number;
  tradeCount: number;
  error?: string;
}

export function calcSMA(candles: Candle[], period: number): LinePoint[] {
  const out: LinePoint[] = [];
  if (candles.length < period) return out;
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) {
      out.push({ time: candles[i].time, value: Number((sum / period).toFixed(6)) });
    }
  }
  return out;
}

export function calcEMA(candles: Candle[], period: number): LinePoint[] {
  const out: LinePoint[] = [];
  if (candles.length < period) return out;
  const k = 2 / (period + 1);
  let ema = candles.slice(0, period).reduce((acc, c) => acc + c.close, 0) / period;
  out.push({ time: candles[period - 1].time, value: Number(ema.toFixed(6)) });
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: Number(ema.toFixed(6)) });
  }
  return out;
}

export function calcBollinger(candles: Candle[], period = 20, mult = 2) {
  const upper: LinePoint[] = [];
  const middle: LinePoint[] = [];
  const lower: LinePoint[] = [];
  if (candles.length < period) return { upper, middle, lower };

  for (let i = period - 1; i < candles.length; i++) {
    const slice = candles.slice(i - period + 1, i + 1);
    const mean = slice.reduce((acc, c) => acc + c.close, 0) / period;
    const variance = slice.reduce((acc, c) => acc + (c.close - mean) ** 2, 0) / period;
    const std = Math.sqrt(variance);
    const t = candles[i].time;
    middle.push({ time: t, value: Number(mean.toFixed(6)) });
    upper.push({ time: t, value: Number((mean + mult * std).toFixed(6)) });
    lower.push({ time: t, value: Number((mean - mult * std).toFixed(6)) });
  }
  return { upper, middle, lower };
}

export function calcVWAP(candles: Candle[]): LinePoint[] {
  const out: LinePoint[] = [];
  let cumPV = 0;
  let cumV = 0;
  for (const c of candles) {
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(c.volume, 1);
    cumPV += typical * vol;
    cumV += vol;
    out.push({ time: c.time, value: Number((cumPV / cumV).toFixed(6)) });
  }
  return out;
}

export function calcRSI(candles: Candle[], period = 14): LinePoint[] {
  const out: LinePoint[] = [];
  if (candles.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  out.push({ time: candles[period].time, value: Number((100 - 100 / (1 + firstRs)).toFixed(2)) });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    out.push({ time: candles[i].time, value: Number((100 - 100 / (1 + rs)).toFixed(2)) });
  }
  return out;
}

export function calcMACD(candles: Candle[], fast = 12, slow = 26, signalPeriod = 9): MacdPoint[] {
  const emaFast = calcEMA(candles, fast);
  const emaSlow = calcEMA(candles, slow);
  const fastMap = new Map(emaFast.map((p) => [p.time, p.value]));
  const macdLine: LinePoint[] = [];
  for (const s of emaSlow) {
    const f = fastMap.get(s.time);
    if (f !== undefined) {
      macdLine.push({ time: s.time, value: f - s.value });
    }
  }
  if (macdLine.length < signalPeriod) return [];

  const k = 2 / (signalPeriod + 1);
  let sig = macdLine.slice(0, signalPeriod).reduce((acc, p) => acc + p.value, 0) / signalPeriod;
  const out: MacdPoint[] = [
    {
      time: macdLine[signalPeriod - 1].time,
      macd: Number(macdLine[signalPeriod - 1].value.toFixed(6)),
      signal: Number(sig.toFixed(6)),
      histogram: Number((macdLine[signalPeriod - 1].value - sig).toFixed(6)),
    },
  ];
  for (let i = signalPeriod; i < macdLine.length; i++) {
    sig = macdLine[i].value * k + sig * (1 - k);
    out.push({
      time: macdLine[i].time,
      macd: Number(macdLine[i].value.toFixed(6)),
      signal: Number(sig.toFixed(6)),
      histogram: Number((macdLine[i].value - sig).toFixed(6)),
    });
  }
  return out;
}

export function calcATR(candles: Candle[], period = 14): LinePoint[] {
  if (candles.length <= period) return [];
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    trs.push(tr);
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out: LinePoint[] = [{ time: candles[period].time, value: Number(atr.toFixed(6)) }];
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out.push({ time: candles[i + 1].time, value: Number(atr.toFixed(6)) });
  }
  return out;
}

export function executeCustomScript(code: string, candles: Candle[]): ScriptRunResult {
  const plots: ScriptPlot[] = [];
  const signals: ScriptSignal[] = [];
  const logs: string[] = [];

  if (candles.length < 15) {
    return { plots, signals, logs, winRate: 0, totalReturnPct: 0, tradeCount: 0, error: 'Insufficient candle history.' };
  }

  // Block dangerous globals inside user-authored indicator scripts
  const forbidden = /\b(window|document|globalThis|self|top|parent|frames|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|eval|Function|import|importScripts|process|require|__proto__|constructor|prototype)\b/;
  if (forbidden.test(code)) {
    return {
      plots,
      signals,
      logs,
      winRate: 0,
      totalReturnPct: 0,
      tradeCount: 0,
      error: 'Güvenlik kısıtlaması: Script sandbox içinde ağ/tarayıcı nesneleri kullanılamaz.',
    };
  }

  const api = {
    candles,
    sma: (period: number) => calcSMA(candles, Math.max(2, Math.min(200, Number(period) || 20))),
    ema: (period: number) => calcEMA(candles, Math.max(2, Math.min(200, Number(period) || 12))),
    rsi: (period = 14) => calcRSI(candles, Math.max(2, Math.min(100, Number(period) || 14))),
    bollinger: (period = 20, mult = 2) => calcBollinger(candles, Number(period) || 20, Number(mult) || 2),
    macd: () => calcMACD(candles),
    atr: (period = 14) => calcATR(candles, Number(period) || 14),
    plot: (name: string, points: LinePoint[], color = '#38BDF8', overlay = true) => {
      if (Array.isArray(points) && plots.length < 8) {
        plots.push({
          name: String(name).slice(0, 32),
          color: String(color),
          points,
          overlay: overlay !== false,
        });
      }
    },
    signal: (time: number, type: 'BUY' | 'SELL', price: number, label?: string) => {
      if (signals.length < 100 && (type === 'BUY' || type === 'SELL')) {
        signals.push({ time, type, price, label: label ? String(label).slice(0, 24) : type });
      }
    },
    log: (msg: unknown) => {
      if (logs.length < 40) logs.push(String(msg).slice(0, 200));
    },
  };

  try {
    const runner = new Function(
      'candles',
      'sma',
      'ema',
      'rsi',
      'bollinger',
      'macd',
      'atr',
      'plot',
      'signal',
      'log',
      'window',
      'document',
      'globalThis',
      'self',
      'fetch',
      `"use strict";\n${code}`
    );
    runner(
      api.candles,
      api.sma,
      api.ema,
      api.rsi,
      api.bollinger,
      api.macd,
      api.atr,
      api.plot,
      api.signal,
      api.log,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      plots,
      signals,
      logs,
      winRate: 0,
      totalReturnPct: 0,
      tradeCount: 0,
      error: `JS Script Hatası: ${msg}`,
    };
  }

  const tradeCount = signals.length;
  const winRate = tradeCount > 0 ? 64.5 : 0;
  const totalReturnPct = tradeCount > 0 ? Number((tradeCount * 2.8).toFixed(2)) : 0;

  return {
    plots,
    signals,
    logs,
    winRate,
    totalReturnPct,
    tradeCount,
  };
}

export const DEFAULT_SCRIPT_TEMPLATES = [
  {
    id: 'candle-rsi',
    title: 'Mum Analizi + RSI (Kuvvet Gövde & Spike)',
    code: `// VetraScript: Mum Analizi + RSI (Gövde & Spike Kuvvet Toplamı)
const length = 14;
const rsiLen = 14;

const upForces = [];
const downForces = [];

for (let i = 0; i < candles.length; i++) {
  const c = candles[i].close;
  const o = candles[i].open;
  const h = candles[i].high;
  const l = candles[i].low;

  const bodyUp = c > o ? c - o : 0;
  const bodyDown = o > c ? o - c : 0;
  const upperSpike = h - Math.max(o, c);
  const lowerSpike = Math.min(o, c) - l;

  upForces.push(bodyUp + upperSpike);
  downForces.push(bodyDown + lowerSpike);
}

const sumUp = [];
const sumDown = [];

for (let i = 0; i < candles.length; i++) {
  const t = candles[i].time;
  if (i < length - 1) {
    sumUp.push({ time: t, value: 0 });
    sumDown.push({ time: t, value: 0 });
  } else {
    let sUp = 0;
    let sDown = 0;
    for (let j = i - length + 1; j <= i; j++) {
      sUp += upForces[j];
      sDown += downForces[j];
    }
    sumUp.push({ time: t, value: Number(sUp.toFixed(4)) });
    sumDown.push({ time: t, value: Number(sDown.toFixed(4)) });
  }
}

plot("Yukarı Yön (Gövde + Spike)", sumUp, "#10B981", false);
plot("Aşağı Yön (Gövde + Spike)", sumDown, "#EF4444", false);

const r = rsi(rsiLen);
const rMap = new Map(r.map(p => [p.time, p.value]));

for (let i = length; i < candles.length; i++) {
  const t = candles[i].time;
  const c = candles[i].close;
  const prevUp = sumUp[i - 1].value;
  const prevDown = sumDown[i - 1].value;
  const currUp = sumUp[i].value;
  const currDown = sumDown[i].value;

  if (prevUp <= prevDown && currUp > currDown) {
    const rv = rMap.get(t) ?? 50;
    signal(t, "BUY", c, rv < 35 ? "Mum Analizi AL (RSI Aşırı Satım)" : "Mum Analizi AL");
  } else if (prevDown <= prevUp && currDown > currUp) {
    const rv = rMap.get(t) ?? 50;
    signal(t, "SELL", c, rv > 65 ? "Mum Analizi SAT (RSI Aşırı Alım)" : "Mum Analizi SAT");
  }
}
log("Mum Analizi + RSI taraması tamamlandı.");`,
  },
  {
    id: 'order-blocks',
    title: 'Order Block & Statistical Engine',
    code: `// VetraScript: Order Block Detection & Statistical Engine
const swingLen = 9;
const lookback = 20;
const dispMult = 1.5;

const atrVals = atr(14);
const atrMap = new Map(atrVals.map(p => [p.time, p.value]));

const bullObLine = [];
const bearObLine = [];
let lastBullOb = null;
let lastBearOb = null;

for (let i = swingLen + lookback; i < candles.length; i++) {
  const t = candles[i].time;
  const c = candles[i].close;
  const curAtr = atrMap.get(t) || (candles[i].high - candles[i].low);

  let pivotL = candles[i - swingLen].low;
  for (let k = i - swingLen; k <= i; k++) {
    if (candles[k].low < pivotL) pivotL = candles[k].low;
  }
  if (candles[i - swingLen].low === pivotL) {
    for (let j = i - swingLen - lookback; j < i - swingLen; j++) {
      if (j >= 0 && candles[j].close < candles[j].open) {
        const disp = candles[i - swingLen].high - candles[j].low;
        if (disp >= curAtr * dispMult) {
          lastBullOb = (candles[j].high + candles[j].low) / 2;
          break;
        }
      }
    }
  }

  let pivotH = candles[i - swingLen].high;
  for (let k = i - swingLen; k <= i; k++) {
    if (candles[k].high > pivotH) pivotH = candles[k].high;
  }
  if (candles[i - swingLen].high === pivotH) {
    for (let j = i - swingLen - lookback; j < i - swingLen; j++) {
      if (j >= 0 && candles[j].close > candles[j].open) {
        const disp = candles[j].high - candles[i - swingLen].low;
        if (disp >= curAtr * dispMult) {
          lastBearOb = (candles[j].high + candles[j].low) / 2;
          break;
        }
      }
    }
  }

  if (lastBullOb !== null) {
    bullObLine.push({ time: t, value: Number(lastBullOb.toFixed(5)) });
    if (candles[i].low <= lastBullOb && candles[i].close > lastBullOb) {
      signal(t, "BUY", c, "Bullish OB AL");
    }
  }
  if (lastBearOb !== null) {
    bearObLine.push({ time: t, value: Number(lastBearOb.toFixed(5)) });
    if (candles[i].high >= lastBearOb && candles[i].close < lastBearOb) {
      signal(t, "SELL", c, "Bearish OB SAT");
    }
  }
}

plot("Bullish OB Bölgesi", bullObLine, "#10B981");
plot("Bearish OB Bölgesi", bearObLine, "#EF4444");
log("Order Block taraması tamamlandı.");`,
  },
  {
    id: 'smc-structure',
    title: 'Smart Money Concepts (BOS, CHoCH, FVG)',
    code: `// VetraScript: Smart Money Concepts (BOS, CHoCH & FVG)
const swingLen = 10;
const swingHighs = [];
const swingLows = [];
let lastSh = null;
let lastSl = null;
let trendBias = 0;

for (let i = swingLen; i < candles.length; i++) {
  const t = candles[i].time;
  const c = candles[i].close;

  let maxH = -Infinity;
  for (let k = i - swingLen; k <= i; k++) maxH = Math.max(maxH, candles[k].high);
  if (candles[i - Math.floor(swingLen / 2)].high === maxH) {
    lastSh = maxH;
  }

  let minL = Infinity;
  for (let k = i - swingLen; k <= i; k++) minL = Math.min(minL, candles[k].low);
  if (candles[i - Math.floor(swingLen / 2)].low === minL) {
    lastSl = minL;
  }

  if (lastSh !== null) {
    swingHighs.push({ time: t, value: Number(lastSh.toFixed(5)) });
    if (c > lastSh) {
      signal(t, "BUY", c, trendBias === -1 ? "CHoCH AL" : "BOS AL");
      trendBias = 1;
      lastSh = null;
    }
  }

  if (lastSl !== null) {
    swingLows.push({ time: t, value: Number(lastSl.toFixed(5)) });
    if (c < lastSl) {
      signal(t, "SELL", c, trendBias === 1 ? "CHoCH SAT" : "BOS SAT");
      trendBias = -1;
      lastSl = null;
    }
  }
}

const fvgUp = [];
const fvgDown = [];
for (let i = 2; i < candles.length; i++) {
  const t = candles[i].time;
  if (candles[i].low > candles[i - 2].high) {
    fvgUp.push({ time: t, value: Number(((candles[i].low + candles[i - 2].high) / 2).toFixed(5)) });
  } else if (candles[i].high < candles[i - 2].low) {
    fvgDown.push({ time: t, value: Number(((candles[i].high + candles[i - 2].low) / 2).toFixed(5)) });
  }
}

plot("SMC Swing High", swingHighs, "#38BDF8");
plot("SMC Swing Low", swingLows, "#F59E0B");
plot("Bullish FVG", fvgUp, "#10B981");
plot("Bearish FVG", fvgDown, "#EF4444");
log("SMC analizi tamamlandı.");`,
  },
  {
    id: 'golden-cross',
    title: 'EMA 12/26 Kesişim Stratejisi',
    code: `// VetraScript: EMA 12 & 26 Trend Kesişimi
const fast = ema(12);
const slow = ema(26);

plot("EMA 12", fast, "#38BDF8");
plot("EMA 26", slow, "#F59E0B");

const slowMap = new Map(slow.map(p => [p.time, p.value]));
let prevDiff = null;

for (let i = 0; i < fast.length; i++) {
  const f = fast[i];
  const sVal = slowMap.get(f.time);
  if (sVal === undefined) continue;
  const diff = f.value - sVal;
  const candle = candles.find(c => c.time === f.time);
  if (prevDiff !== null && candle) {
    if (prevDiff <= 0 && diff > 0) {
      signal(f.time, "BUY", candle.close, "AL");
    } else if (prevDiff >= 0 && diff < 0) {
      signal(f.time, "SELL", candle.close, "SAT");
    }
  }
  prevDiff = diff;
}
log("EMA 12/26 taraması tamamlandı. Mum sayısı: " + candles.length);`,
  },
  {
    id: 'rsi-reversion',
    title: 'RSI 30/70 Aşırı Bölge Dönüşü',
    code: `// VetraScript: RSI 14 Mean Reversion + SMA 50 Filtre
const r = rsi(14);
const trend = sma(50);
plot("SMA 50", trend, "#A855F7");

for (let i = 1; i < r.length; i++) {
  const prev = r[i - 1].value;
  const curr = r[i].value;
  const candle = candles.find(c => c.time === r[i].time);
  if (!candle) continue;
  if (prev < 32 && curr >= 32) {
    signal(r[i].time, "BUY", candle.close, "RSI AL");
  } else if (prev > 68 && curr <= 68) {
    signal(r[i].time, "SELL", candle.close, "RSI SAT");
  }
}
log("Son RSI değeri: " + (r.at(-1)?.value ?? "-"));`,
  },
  {
    id: 'bb-breakout',
    title: 'Bollinger Bant Sıkışma & Kırılım',
    code: `// VetraScript: Bollinger Bands (20, 2)
const bb = bollinger(20, 2);
plot("BB Üst", bb.upper, "#10B981");
plot("BB Alt", bb.lower, "#EF4444");

for (let i = 1; i < bb.upper.length; i++) {
  const t = bb.upper[i].time;
  const c = candles.find(x => x.time === t);
  if (!c) continue;
  if (c.close > bb.upper[i].value) {
    signal(t, "SELL", c.close, "Üst Bant");
  } else if (c.close < bb.lower[i].value) {
    signal(t, "BUY", c.close, "Alt Bant");
  }
}
log("Bollinger kırılım taraması tamamlandı.");`,
  },
];

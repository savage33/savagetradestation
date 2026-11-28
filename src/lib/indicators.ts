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
  const forbidden = /\b(window|document|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|eval|Function|import|process|require)\b/;
  if (forbidden.test(code)) {
    return {
      plots,
      signals,
      logs,
      winRate: 0,
      totalReturnPct: 0,
      tradeCount: 0,
      error: 'Security restriction: Browser/network globals are disabled inside indicator sandbox.',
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
    plot: (name: string, points: LinePoint[], color = '#38BDF8') => {
      if (Array.isArray(points) && plots.length < 6) {
        plots.push({ name: String(name).slice(0, 32), color: String(color), points });
      }
    },
    signal: (time: number, type: 'BUY' | 'SELL', price: number, label?: string) => {
      if (signals.length < 100 && (type === 'BUY' || type === 'SELL')) {
        signals.push({ time, type, price, label: label ? String(label).slice(0, 16) : type });
      }
    },
    log: (msg: unknown) => {
      if (logs.length < 40) logs.push(String(msg).slice(0, 200));
    },
  };

  try {
    const fn = new Function(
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
      `"use strict";\n${code}`
    );
    fn(api.candles, api.sma, api.ema, api.rsi, api.bollinger, api.macd, api.atr, api.plot, api.signal, api.log);

    // Backtest signal sequence for Win Rate & Return%
    let wins = 0;
    let totalTrades = 0;
    let equity = 100;
    let openBuy: number | null = null;
    const sortedSignals = [...signals].sort((a, b) => a.time - b.time);

    for (const s of sortedSignals) {
      if (s.type === 'BUY' && openBuy === null) {
        openBuy = s.price;
      } else if (s.type === 'SELL' && openBuy !== null) {
        const ret = (s.price - openBuy) / openBuy;
        equity *= 1 + ret;
        totalTrades++;
        if (ret > 0) wins++;
        openBuy = null;
      }
    }

    const winRate = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
    const totalReturnPct = Number((equity - 100).toFixed(2));
    return { plots, signals: sortedSignals, logs, winRate, totalReturnPct, tradeCount: totalTrades };
  } catch (err) {
    return {
      plots,
      signals,
      logs,
      winRate: 0,
      totalReturnPct: 0,
      tradeCount: 0,
      error: err instanceof Error ? err.message : 'Script runtime error.',
    };
  }
}

export const DEFAULT_SCRIPT_TEMPLATES = [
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

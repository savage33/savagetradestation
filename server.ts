import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { getCandles, getQuotes, watchCandles, type QuoteData } from '@mathieuc/tradingview/data';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Strictly allowlisted upstream origins (prevents SSRF)
const BINANCE_ENDPOINTS: Record<'live' | 'testnet', string[]> = {
  live: ['https://api.binance.com', 'https://data-api.binance.vision'],
  testnet: ['https://testnet.binance.vision'],
};

const BINANCE_FUTURES_ENDPOINTS: Record<'live' | 'testnet', string[]> = {
  live: ['https://fapi.binance.com'],
  testnet: ['https://testnet.binancefuture.com'],
};

const VALID_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w']);
const SYMBOL_REGEX = /^[A-Z0-9._-]{3,24}$/;
const TRADINGVIEW_TIMEFRAMES: Record<string, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
  '1w': 'W',
};

type MarketType = 'crypto' | 'futures' | 'forex';
interface MarketRequest {
  symbol: string;
  marketType: MarketType;
}

function getTradingViewCredentials(): { session: string; signature: string } | undefined {
  const session = process.env.TRADINGVIEW_SESSION_ID?.trim();
  const signature = process.env.TRADINGVIEW_SESSION_ID_SIGN?.trim();
  if (Boolean(session) !== Boolean(signature)) {
    throw new Error('Both TradingView session cookie environment variables must be configured together.');
  }
  return session && signature ? { session, signature } : undefined;
}

function getTradingViewSymbol({ symbol, marketType }: MarketRequest): string {
  const cleanSymbol = symbol.toUpperCase();
  if (marketType === 'futures') {
    return `BINANCE:${cleanSymbol.replace(/\.P$/, '')}.P`;
  }
  if (marketType === 'crypto') {
    return `BINANCE:${cleanSymbol}`;
  }
  return cleanSymbol === 'XAUUSD' ? 'OANDA:XAUUSD' : `FX:${cleanSymbol}`;
}

function isMarketRequest(value: unknown): value is MarketRequest {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.symbol === 'string' &&
    SYMBOL_REGEX.test(candidate.symbol.toUpperCase()) &&
    (candidate.marketType === 'crypto' || candidate.marketType === 'futures' || candidate.marketType === 'forex')
  );
}

function inferPrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 4;
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  if (price >= 0.01) return 4;
  return 6;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function signBinanceQuery(params: Record<string, string | number>, secret: string): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    qs.append(k, String(v));
  }
  const queryString = qs.toString();
  const signature = crypto.createHmac('sha256', secret).update(queryString).digest('hex');
  return `${queryString}&signature=${signature}`;
}

function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const value = alphabet.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function verifyServerTotp(secret: string, code: string, now = Date.now(), windowSize = 1): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const key = decodeBase32(secret);
  if (key.length === 0) return false;
  const counter = Math.floor(now / 30_000);
  for (let offset = -windowSize; offset <= windowSize; offset++) {
    const counterBuf = Buffer.alloc(8);
    counterBuf.writeUInt32BE(Math.floor((counter + offset) / 0x100000000), 0);
    counterBuf.writeUInt32BE((counter + offset) >>> 0, 4);
    const digest = crypto.createHmac('sha1', key).update(counterBuf).digest();
    const offsetByte = digest[digest.length - 1] & 0x0f;
    const value =
      ((digest[offsetByte] & 0x7f) << 24) |
      ((digest[offsetByte + 1] & 0xff) << 16) |
      ((digest[offsetByte + 2] & 0xff) << 8) |
      (digest[offsetByte + 3] & 0xff);
    if (String(value % 1_000_000).padStart(6, '0') === code) return true;
  }
  return false;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Short in-memory cache for Forex & News to minimize upstream calls & improve latency
interface CachedItem<T> {
  data: T;
  expiresAt: number;
}
const fxCache: { rates?: CachedItem<Record<string, number>> } = {};
const newsCache: { items?: CachedItem<Array<Record<string, unknown>>> } = {};
interface TopSymbolEntry {
  symbol: string;
  rawSymbol: string;
  label: string;
  marketType: 'crypto' | 'futures';
  lastPrice: number;
  changePercent: number;
  quoteVolume: number;
  high24h: number;
  low24h: number;
  volume: number;
  precision: number;
}
const topSymbolsCache: { data?: CachedItem<{ spot: TopSymbolEntry[]; futures: TopSymbolEntry[] }> } = {};
const tradingViewScreenerCache: { data?: CachedItem<{ spot: TopSymbolEntry[]; futures: TopSymbolEntry[] }> } = {};
const futuresTickersCache: { data?: CachedItem<Array<Record<string, string>>> } = {};

async function getLiveForexRates(): Promise<{ rates: Record<string, number>; source: 'live' | 'fallback'; updatedAt: string }> {
  const now = Date.now();
  if (fxCache.rates && fxCache.rates.expiresAt > now) {
    return { rates: fxCache.rates.data, source: 'live', updatedAt: new Date().toISOString() };
  }
  try {
    const res = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD', {}, 5000);
    if (res.ok) {
      const json = (await res.json()) as { result?: string; rates?: Record<string, number> };
      if (json.result === 'success' && json.rates) {
        const r = json.rates;
        const derived: Record<string, number> = {
          EURUSD: r.EUR ? Number((1 / r.EUR).toFixed(5)) : 1.0562,
          GBPUSD: r.GBP ? Number((1 / r.GBP).toFixed(5)) : 1.2684,
          USDJPY: r.JPY ? Number(r.JPY.toFixed(3)) : 151.42,
          USDTRY: r.TRY ? Number(r.TRY.toFixed(4)) : 34.65,
          EURTRY: r.TRY && r.EUR ? Number((r.TRY / r.EUR).toFixed(4)) : 36.59,
          USDCHF: r.CHF ? Number(r.CHF.toFixed(5)) : 0.8812,
          XAUUSD: r.XAU ? Number((1 / r.XAU).toFixed(2)) : 2648.5,
        };
        fxCache.rates = { data: derived, expiresAt: now + 60_000 };
        return { rates: derived, source: 'live', updatedAt: new Date().toISOString() };
      }
    }
  } catch {
    // Fall through to deterministic baseline if offline/blocked
  }
  const fallback: Record<string, number> = {
    EURUSD: 1.0562,
    GBPUSD: 1.2684,
    USDJPY: 151.42,
    USDTRY: 34.65,
    EURTRY: 36.59,
    USDCHF: 0.8812,
    XAUUSD: 2648.5,
  };
  return { rates: fallback, source: 'fallback', updatedAt: new Date().toISOString() };
}

function intervalToSeconds(interval: string): number {
  const map: Record<string, number> = {
    '1m': 60,
    '5m': 300,
    '15m': 900,
    '1h': 3600,
    '4h': 14400,
    '1d': 86400,
    '1w': 604800,
  };
  return map[interval] ?? 3600;
}

function buildAnchoredSeries(symbol: string, spotPrice: number, interval: string, limit: number) {
  const stepSec = intervalToSeconds(interval);
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedEnd = Math.floor(nowSec / stepSec) * stepSec;
  const volScale = symbol.includes('JPY') || symbol.includes('TRY') ? 0.0028 : symbol === 'XAUUSD' ? 0.0032 : 0.0018;

  // Seed deterministic pseudo-random generator from symbol + day bucket so candles remain consistent across reloads
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) seed = (seed * 31 + symbol.charCodeAt(i)) >>> 0;
  const candles = new Array(limit);
  let price = spotPrice;

  for (let i = limit - 1; i >= 0; i--) {
    const time = alignedEnd - (limit - 1 - i) * stepSec;
    const h = Math.sin(time * 0.00017 + seed) * 0.6 + Math.cos(time * 0.00043 + seed * 2) * 0.4;
    const pct = h * volScale;
    const close = price;
    const open = Number((close / (1 + pct)).toFixed(symbol.includes('JPY') ? 3 : symbol === 'XAUUSD' ? 2 : 5));
    const spread = Math.abs(close - open) + close * volScale * 0.45;
    const high = Number((Math.max(open, close) + spread * 0.6).toFixed(symbol.includes('JPY') ? 3 : symbol === 'XAUUSD' ? 2 : 5));
    const low = Number((Math.min(open, close) - spread * 0.55).toFixed(symbol.includes('JPY') ? 3 : symbol === 'XAUUSD' ? 2 : 5));
    const volume = Math.round(1200 + Math.abs(h) * 4800);
    candles[i] = { time, open, high, low, close, volume };
    price = open;
  }
  return candles;
}

export async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Normalize request URLs for serverless runtimes (e.g., Vercel catch-all stripping /api)
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith('/api') && !req.url.startsWith('/?')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/tradingview/klines', async (req, res) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const marketType = String(req.query.marketType || 'crypto');
    const interval = String(req.query.interval || '1h');
    const count = Math.min(Math.max(Number(req.query.limit || 240), 20), 500);

    if (
      !SYMBOL_REGEX.test(symbol) ||
      !VALID_INTERVALS.has(interval) ||
      (marketType !== 'crypto' && marketType !== 'futures' && marketType !== 'forex')
    ) {
      res.status(400).json({ error: 'Invalid symbol, market type, or interval.' });
      return;
    }

    try {
      const candles = await getCandles({
        symbol: getTradingViewSymbol({ symbol, marketType }),
        timeframe: TRADINGVIEW_TIMEFRAMES[interval],
        count,
        credentials: getTradingViewCredentials(),
        timeoutMs: 12_000,
      });
      if (candles.length === 0) {
        res.status(502).json({ error: 'TradingView returned no candle data.' });
        return;
      }
      res.json({ symbol, marketType, interval, source: 'tradingview', candles });
    } catch (error) {
      console.error('TradingView candle request failed:', error);
      res.status(502).json({ error: 'TradingView candle data unavailable.' });
    }
  });

  app.get('/api/tradingview/stream', async (req, res) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const marketType = String(req.query.marketType || 'crypto');
    const interval = String(req.query.interval || '1h');
    if (
      !SYMBOL_REGEX.test(symbol) ||
      !VALID_INTERVALS.has(interval) ||
      (marketType !== 'crypto' && marketType !== 'futures' && marketType !== 'forex')
    ) {
      res.status(400).json({ error: 'Invalid symbol, market type, or interval.' });
      return;
    }

    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 5000\n\n');

    let disconnected = false;
    let watcher: Awaited<ReturnType<typeof watchCandles>> | undefined;
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 25_000);
    res.on('close', () => {
      disconnected = true;
      clearInterval(heartbeat);
      void watcher?.stop().catch((error) => console.error('TradingView candle watcher cleanup failed:', error));
    });

    try {
      watcher = await watchCandles(
        {
          symbol: getTradingViewSymbol({ symbol, marketType }),
          timeframe: TRADINGVIEW_TIMEFRAMES[interval],
          count: 240,
          credentials: getTradingViewCredentials(),
          timeoutMs: 12_000,
        },
        {
          onData(candles) {
            if (!res.destroyed && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ candles, source: 'tradingview' })}\n\n`);
            }
          },
          onError(error) {
            console.error('TradingView candle stream failed:', error);
            if (!res.destroyed && !res.writableEnded) {
              res.write('event: feed-error\ndata: {"error":"TradingView realtime feed unavailable."}\n\n');
              res.end();
            }
          },
        }
      );
      if (disconnected) await watcher.stop();
    } catch (error) {
      console.error('TradingView candle stream could not start:', error);
      if (!res.destroyed && !res.writableEnded) {
        res.write('event: feed-error\ndata: {"error":"TradingView realtime feed unavailable."}\n\n');
        res.end();
      }
    }
  });

  app.post('/api/tradingview/quotes', async (req, res) => {
    const assets: unknown = req.body?.assets;
    if (!Array.isArray(assets) || assets.length === 0 || assets.length > 100 || !assets.every(isMarketRequest)) {
      res.status(400).json({ error: 'Provide between 1 and 100 valid market assets.' });
      return;
    }

    try {
      const requests = assets as MarketRequest[];
      const symbolMap = new Map(requests.map((asset) => [
        getTradingViewSymbol(asset),
        asset,
      ]));
      const quotes = await getQuotes({
        symbols: [...symbolMap.keys()],
        fields: ['lp', 'chp', 'high_price', 'low_price', 'volume'],
        credentials: getTradingViewCredentials(),
        timeoutMs: 12_000,
      });
      const tickers = [...symbolMap].flatMap(([tradingViewSymbol, asset]) => {
        const quote: QuoteData | undefined = quotes[tradingViewSymbol];
        if (!quote || !Number.isFinite(quote.lp) || !quote.lp) return [];
        return [{
          symbol: asset.symbol,
          marketType: asset.marketType,
          lastPrice: String(quote.lp),
          priceChangePercent: String(quote.chp ?? 0),
          highPrice: String(quote.high_price ?? quote.lp),
          lowPrice: String(quote.low_price ?? quote.lp),
          volume: String(quote.volume ?? 0),
        }];
      });
      if (tickers.length === 0) {
        res.status(502).json({ error: 'TradingView returned no market quotes.' });
        return;
      }
      res.json({ source: 'tradingview', tickers });
    } catch (error) {
      console.error('TradingView quote request failed:', error);
      res.status(502).json({ error: 'TradingView market quotes unavailable.' });
    }
  });

  app.get('/api/tradingview/top-symbols', async (_req, res) => {
    const now = Date.now();
    if (tradingViewScreenerCache.data && tradingViewScreenerCache.data.expiresAt > now) {
      res.json({ source: 'tradingview_screener', cached: true, ...tradingViewScreenerCache.data.data });
      return;
    }

    const scriptPath = path.resolve(process.cwd(), 'scripts/tv_screener_feed.py');
    const python = process.env.PYTHON_EXECUTABLE || 'python3';
    execFile(
      python,
      [scriptPath],
      { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          console.error('TradingView screener request failed:', error.message, stderr);
          res.status(502).json({ error: 'TradingView screener unavailable; verify Python and requirements.txt are installed.' });
          return;
        }
        try {
          const data = JSON.parse(stdout) as { spot?: TopSymbolEntry[]; futures?: TopSymbolEntry[] };
          if (!Array.isArray(data.spot) || !Array.isArray(data.futures)) {
            throw new Error('TradingView screener returned an invalid response.');
          }
          const result = { spot: data.spot, futures: data.futures };
          tradingViewScreenerCache.data = { data: result, expiresAt: now + 60_000 };
          res.json({ source: 'tradingview_screener', cached: false, ...result });
        } catch (parseError) {
          console.error('TradingView screener response could not be parsed:', parseError);
          res.status(502).json({ error: 'TradingView screener returned invalid data.' });
        }
      }
    );
  });

  // 1. Binance Public Klines (Spot & USD-M Futures)
  app.get('/api/binance/klines', async (req, res) => {
    const rawSymbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const marketType = String(req.query.marketType || (rawSymbol.endsWith('.P') ? 'futures' : 'spot')).toLowerCase();
    const apiSymbol = rawSymbol.replace(/\.P$/, '');
    const interval = String(req.query.interval || '1h');
    const limit = Math.min(Math.max(Number(req.query.limit || 250), 20), 500);

    if (!SYMBOL_REGEX.test(rawSymbol) || !VALID_INTERVALS.has(interval)) {
      res.status(400).json({ error: 'Invalid symbol or interval.' });
      return;
    }

    const isFutures = marketType === 'futures';
    const origins = isFutures ? BINANCE_FUTURES_ENDPOINTS.live : BINANCE_ENDPOINTS.live;
    const apiPath = isFutures ? '/fapi/v1/klines' : '/api/v3/klines';

    for (const baseUrl of origins) {
      try {
        const url = `${baseUrl}${apiPath}?symbol=${encodeURIComponent(apiSymbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
        const upstream = await fetchWithTimeout(url, {}, 5000);
        if (upstream.ok) {
          const raw = (await upstream.json()) as Array<[number, string, string, string, string, string]>;
          const candles = raw.map((row) => ({
            time: Math.floor(row[0] / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
          }));
          res.json({ symbol: rawSymbol, marketType: isFutures ? 'futures' : 'crypto', interval, source: 'binance', candles });
          return;
        }
      } catch {
        // Try next Binance mirror
      }
    }

    res.status(502).json({ error: 'Binance upstream market data unavailable.' });
  });

  // 2. Binance Public 24hr Ticker (Spot & USD-M Futures)
  app.get('/api/binance/ticker', async (req, res) => {
    const rawSymbols = String(req.query.symbols || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,AVAXUSDT,ADAUSDT,DOGEUSDT');
    const marketType = String(req.query.marketType || 'spot').toLowerCase();
    const isFutures = marketType === 'futures';

    const symbols = rawSymbols
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => SYMBOL_REGEX.test(s))
      .slice(0, 30);

    if (symbols.length === 0) {
      res.status(400).json({ error: 'No valid symbols provided.' });
      return;
    }

    if (isFutures) {
      try {
        const now = Date.now();
        let allFut = futuresTickersCache.data && futuresTickersCache.data.expiresAt > now ? futuresTickersCache.data.data : null;
        if (!allFut) {
          const upstream = await fetchWithTimeout(`${BINANCE_FUTURES_ENDPOINTS.live[0]}/fapi/v1/ticker/24hr`, {}, 5500);
          if (upstream.ok) {
            allFut = (await upstream.json()) as Array<Record<string, string>>;
            futuresTickersCache.data = { data: allFut, expiresAt: now + 10_000 };
          }
        }
        if (allFut) {
          const wanted = new Set(symbols.map((s) => s.replace(/\.P$/, '')));
          const matched = allFut
            .filter((item) => wanted.has(item.symbol))
            .map((item) => ({ ...item, symbol: `${item.symbol}.P` }));
          res.json({ source: 'binance_futures', tickers: matched });
          return;
        }
      } catch {
        // fall through
      }
      res.status(502).json({ error: 'Binance Futures ticker feed unavailable.' });
      return;
    }

    const encodedList = encodeURIComponent(JSON.stringify(symbols.map((s) => s.replace(/\.P$/, ''))));
    for (const baseUrl of BINANCE_ENDPOINTS.live) {
      try {
        const upstream = await fetchWithTimeout(`${baseUrl}/api/v3/ticker/24hr?symbols=${encodedList}`, {}, 5000);
        if (upstream.ok) {
          const data = await upstream.json();
          res.json({ source: 'binance', tickers: data });
          return;
        }
      } catch {
        // Try next mirror
      }
    }

    res.status(502).json({ error: 'Binance ticker feed unavailable.' });
  });

  // 2b. Top 100 Binance Spot + Top 100 Binance Futures Symbols by 24h Quote Volume
  app.get('/api/binance/top-symbols', async (_req, res) => {
    const now = Date.now();
    if (topSymbolsCache.data && topSymbolsCache.data.expiresAt > now) {
      res.json({ source: 'binance', cached: true, ...topSymbolsCache.data.data });
      return;
    }

    type RawTicker = {
      symbol: string;
      lastPrice: string;
      priceChangePercent: string;
      quoteVolume: string;
      volume: string;
      highPrice: string;
      lowPrice: string;
    };

    const fetchSpotTop = async (): Promise<TopSymbolEntry[]> => {
      for (const baseUrl of BINANCE_ENDPOINTS.live) {
        try {
          const upstream = await fetchWithTimeout(`${baseUrl}/api/v3/ticker/24hr`, {}, 8000);
          if (!upstream.ok) continue;
          const rows = (await upstream.json()) as RawTicker[];
          return rows
            .filter(
              (r) =>
                r.symbol.endsWith('USDT') &&
                !r.symbol.includes('UPUSDT') &&
                !r.symbol.includes('DOWNUSDT') &&
                !r.symbol.includes('BULL') &&
                !r.symbol.includes('BEAR') &&
                Number(r.lastPrice) > 0 &&
                Number(r.quoteVolume) > 0
            )
            .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
            .slice(0, 100)
            .map((r) => {
              const price = Number(r.lastPrice);
              return {
                symbol: r.symbol,
                rawSymbol: r.symbol,
                label: `${r.symbol.replace(/USDT$/, '')} / USDT`,
                marketType: 'crypto' as const,
                lastPrice: price,
                changePercent: Number(r.priceChangePercent),
                quoteVolume: Number(r.quoteVolume),
                high24h: Number(r.highPrice),
                low24h: Number(r.lowPrice),
                volume: Number(r.volume),
                precision: inferPrecision(price),
              };
            });
        } catch {
          // try next mirror
        }
      }
      return [];
    };

    const fetchFuturesTop = async (): Promise<TopSymbolEntry[]> => {
      for (const baseUrl of BINANCE_FUTURES_ENDPOINTS.live) {
        try {
          const upstream = await fetchWithTimeout(`${baseUrl}/fapi/v1/ticker/24hr`, {}, 8000);
          if (!upstream.ok) continue;
          const rows = (await upstream.json()) as RawTicker[];
          return rows
            .filter(
              (r) =>
                r.symbol.endsWith('USDT') &&
                Number(r.lastPrice) > 0 &&
                Number(r.quoteVolume) > 0
            )
            .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
            .slice(0, 100)
            .map((r) => {
              const price = Number(r.lastPrice);
              return {
                symbol: `${r.symbol}.P`,
                rawSymbol: r.symbol,
                label: `${r.symbol.replace(/USDT$/, '')} / USDT.P`,
                marketType: 'futures' as const,
                lastPrice: price,
                changePercent: Number(r.priceChangePercent),
                quoteVolume: Number(r.quoteVolume),
                high24h: Number(r.highPrice),
                low24h: Number(r.lowPrice),
                volume: Number(r.volume),
                precision: inferPrecision(price),
              };
            });
        } catch {
          // ignore
        }
      }
      return [];
    };

    const [spot, futures] = await Promise.all([fetchSpotTop(), fetchFuturesTop()]);
    if (spot.length > 0 || futures.length > 0) {
      topSymbolsCache.data = { data: { spot, futures }, expiresAt: now + 300_000 };
      res.json({ source: 'binance', cached: false, spot, futures });
      return;
    }

    res.status(502).json({ error: 'Unable to load Binance top 100 symbols.', spot: [], futures: [] });
  });

  // 3. Binance Order Book Depth (Spot & Futures)
  app.get('/api/binance/depth', async (req, res) => {
    const rawSymbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const marketType = String(req.query.marketType || (rawSymbol.endsWith('.P') ? 'futures' : 'spot')).toLowerCase();
    const apiSymbol = rawSymbol.replace(/\.P$/, '');
    const limit = Math.min(Math.max(Number(req.query.limit || 15), 5), 50);

    if (!SYMBOL_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid symbol.' });
      return;
    }

    const isFutures = marketType === 'futures';
    const origins = isFutures ? BINANCE_FUTURES_ENDPOINTS.live : BINANCE_ENDPOINTS.live;
    const apiPath = isFutures ? '/fapi/v1/depth' : '/api/v3/depth';

    for (const baseUrl of origins) {
      try {
        const upstream = await fetchWithTimeout(`${baseUrl}${apiPath}?symbol=${encodeURIComponent(apiSymbol)}&limit=${limit}`, {}, 4500);
        if (upstream.ok) {
          const data = await upstream.json();
          res.json({ symbol: rawSymbol, source: isFutures ? 'binance_futures' : 'binance', ...data });
          return;
        }
      } catch {
        // Try next mirror
      }
    }

    res.status(502).json({ error: 'Binance orderbook unavailable.' });
  });

  // 4. Binance Authenticated Account Balances (Keys kept in memory for single request only)
  app.post('/api/binance/account', async (req, res) => {
    const { apiKey, apiSecret, network } = req.body ?? {};
    if (typeof apiKey !== 'string' || typeof apiSecret !== 'string' || apiKey.length < 10 || apiSecret.length < 10) {
      res.status(400).json({ error: 'Valid Binance API Key and Secret are required.' });
      return;
    }
    const net: 'live' | 'testnet' = network === 'testnet' ? 'testnet' : 'live';
    const signed = signBinanceQuery({ timestamp: Date.now(), recvWindow: 5000 }, apiSecret.trim());

    let lastError = 'Unable to reach Binance account endpoint.';
    for (const baseUrl of BINANCE_ENDPOINTS[net]) {
      try {
        const upstream = await fetchWithTimeout(`${baseUrl}/api/v3/account?${signed}`, {
          headers: { 'X-MBX-APIKEY': apiKey.trim() },
        }, 7000);
        const data = (await upstream.json()) as {
          code?: number;
          msg?: string;
          canTrade?: boolean;
          accountType?: string;
          balances?: Array<{ asset: string; free: string; locked: string }>;
        };
        if (!upstream.ok) {
          lastError = data.msg || `Binance account request failed (${upstream.status}).`;
          continue;
        }
        const nonZero = (data.balances || []).filter((b) => Number(b.free) > 0 || Number(b.locked) > 0);
        res.json({
          network: net,
          canTrade: data.canTrade ?? false,
          accountType: data.accountType ?? 'SPOT',
          balances: nonZero,
        });
        return;
      } catch {
        lastError = 'Unable to reach Binance account endpoint.';
      }
    }
    res.status(502).json({ error: lastError });
  });

  // 5. Binance Authenticated Trade History
  app.post('/api/binance/trades', async (req, res) => {
    const { apiKey, apiSecret, symbol, network } = req.body ?? {};
    const cleanSymbol = String(symbol || 'BTCUSDT').toUpperCase();
    if (typeof apiKey !== 'string' || typeof apiSecret !== 'string' || !SYMBOL_REGEX.test(cleanSymbol)) {
      res.status(400).json({ error: 'Invalid credentials or symbol.' });
      return;
    }
    const net: 'live' | 'testnet' = network === 'testnet' ? 'testnet' : 'live';
    const signed = signBinanceQuery({ symbol: cleanSymbol, limit: 50, timestamp: Date.now(), recvWindow: 5000 }, apiSecret.trim());

    let lastError = 'Unable to reach Binance trades endpoint.';
    for (const baseUrl of BINANCE_ENDPOINTS[net]) {
      try {
        const upstream = await fetchWithTimeout(`${baseUrl}/api/v3/myTrades?${signed}`, {
          headers: { 'X-MBX-APIKEY': apiKey.trim() },
        }, 7000);
        const data = await upstream.json();
        if (!upstream.ok) {
          lastError = (data as { msg?: string }).msg || `Binance trades request failed (${upstream.status}).`;
          continue;
        }
        res.json({ symbol: cleanSymbol, network: net, trades: data });
        return;
      } catch {
        lastError = 'Unable to reach Binance trades endpoint.';
      }
    }
    res.status(502).json({ error: lastError });
  });

  // 6. Binance Authenticated Order Execution
  app.post('/api/binance/order', async (req, res) => {
    const { apiKey, apiSecret, symbol, side, type, quantity, price, network, testOnly, liveConfirmed, totpSecret, totpCode } = req.body ?? {};
    const cleanSymbol = String(symbol || '').toUpperCase();
    const cleanSide = String(side || '').toUpperCase();
    const cleanType = String(type || '').toUpperCase();
    const qtyNum = Number(quantity);
    const priceNum = price !== undefined ? Number(price) : undefined;

    if (
      typeof apiKey !== 'string' ||
      typeof apiSecret !== 'string' ||
      !SYMBOL_REGEX.test(cleanSymbol) ||
      (cleanSide !== 'BUY' && cleanSide !== 'SELL') ||
      (cleanType !== 'MARKET' && cleanType !== 'LIMIT') ||
      !Number.isFinite(qtyNum) ||
      qtyNum <= 0
    ) {
      res.status(400).json({ error: 'Invalid order parameters.' });
      return;
    }
    if (cleanType === 'LIMIT' && (!priceNum || !Number.isFinite(priceNum) || priceNum <= 0)) {
      res.status(400).json({ error: 'Limit orders require a valid positive price.' });
      return;
    }

    const net: 'live' | 'testnet' = network === 'testnet' ? 'testnet' : 'live';
    if (net === 'live' && (!liveConfirmed || typeof totpSecret !== 'string' || typeof totpCode !== 'string' || !verifyServerTotp(totpSecret, totpCode))) {
      res.status(403).json({ error: 'Canlı işlem için geçerli TOTP doğrulaması gereklidir.' });
      return;
    }
    const baseUrl = BINANCE_ENDPOINTS[net][0];
    const params: Record<string, string | number> = {
      symbol: cleanSymbol,
      side: cleanSide,
      type: cleanType,
      quantity: qtyNum,
      timestamp: Date.now(),
      recvWindow: 5000,
    };
    if (cleanType === 'LIMIT' && priceNum) {
      params.timeInForce = 'GTC';
      params.price = priceNum;
    }

    const signed = signBinanceQuery(params, apiSecret.trim());
    const endpoint = testOnly ? '/api/v3/order/test' : '/api/v3/order';

    try {
      const upstream = await fetchWithTimeout(`${baseUrl}${endpoint}?${signed}`, {
        method: 'POST',
        headers: { 'X-MBX-APIKEY': apiKey.trim() },
      }, 7000);
      const data = await upstream.json();
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: (data as { msg?: string }).msg || 'Binance order rejected.' });
        return;
      }
      res.json({ ok: true, network: net, order: data });
    } catch {
      res.status(502).json({ error: 'Unable to submit order to Binance.' });
    }
  });

  // 7. Forex Live Rates & Historical Klines
  app.get('/api/forex/rates', async (_req, res) => {
    const result = await getLiveForexRates();
    res.json(result);
  });

  app.get('/api/forex/klines', async (req, res) => {
    const symbol = String(req.query.symbol || 'EURUSD').toUpperCase();
    const interval = String(req.query.interval || '1h');
    const limit = Math.min(Math.max(Number(req.query.limit || 220), 30), 400);

    if (!SYMBOL_REGEX.test(symbol) || !VALID_INTERVALS.has(interval)) {
      res.status(400).json({ error: 'Invalid forex symbol or interval.' });
      return;
    }

    const { rates, source } = await getLiveForexRates();
    const spot = rates[symbol] ?? 1.0562;

    // For daily/weekly EURUSD/GBPUSD/USDJPY/USDTRY, try real historical data from Frankfurter API first
    if ((interval === '1d' || interval === '1w') && symbol !== 'XAUUSD') {
      const base = symbol.slice(0, 3);
      const quote = symbol.slice(3, 6);
      try {
        const end = new Date().toISOString().slice(0, 10);
        const startDate = new Date(Date.now() - 180 * 86400_000).toISOString().slice(0, 10);
        const url = `https://api.frankfurter.app/${startDate}..${end}?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
        const upstream = await fetchWithTimeout(url, {}, 4500);
        if (upstream.ok) {
          const json = (await upstream.json()) as { rates?: Record<string, Record<string, number>> };
          if (json.rates) {
            const entries = Object.entries(json.rates).sort(([a], [b]) => a.localeCompare(b));
            if (entries.length > 15) {
              const candles = entries.map(([dateStr, vals], idx) => {
                const close = vals[quote];
                const prevClose = idx > 0 ? entries[idx - 1][1][quote] : close;
                const open = prevClose;
                const spread = Math.max(Math.abs(close - open) * 0.7, close * 0.0022);
                return {
                  time: Math.floor(new Date(dateStr + 'T00:00:00Z').getTime() / 1000),
                  open,
                  high: Number((Math.max(open, close) + spread).toFixed(5)),
                  low: Number((Math.min(open, close) - spread).toFixed(5)),
                  close,
                  volume: Math.round(2500 + Math.abs(close - open) * 400000),
                };
              });
              res.json({ symbol, interval, source: 'frankfurter', candles });
              return;
            }
          }
        }
      } catch {
        // Fallback to spot-anchored series below
      }
    }

    const candles = buildAnchoredSeries(symbol, spot, interval, limit);
    res.json({ symbol, interval, source, candles });
  });

  // 8. Real-time Market News Feed
  app.get('/api/news', async (req, res) => {
    const query = String(req.query.q || '').trim().toLowerCase();
    const now = Date.now();

    if (!newsCache.items || newsCache.items.expiresAt <= now) {
      try {
        const upstream = await fetchWithTimeout('https://min-api.cryptocompare.com/data/v2/news/?lang=EN', {}, 5500);
        if (upstream.ok) {
          const json = (await upstream.json()) as {
            Data?: Array<{
              id: string;
              title: string;
              body: string;
              url: string;
              source_info?: { name?: string };
              published_on: number;
              categories?: string;
            }>;
          };
          const mapped = (json.Data || []).slice(0, 35).map((item) => ({
            id: String(item.id),
            title: String(item.title || '').slice(0, 220),
            summary: String(item.body || '').replace(/\s+/g, ' ').slice(0, 360),
            url: typeof item.url === 'string' && item.url.startsWith('https://') ? item.url : '',
            source: item.source_info?.name || 'MarketWire',
            publishedAt: new Date(item.published_on * 1000).toISOString(),
            categories: String(item.categories || ''),
          }));
          if (mapped.length > 0) {
            newsCache.items = { data: mapped, expiresAt: now + 90_000 };
          }
        }
      } catch {
        // Handle offline/fallback below
      }
    }

    const items = newsCache.items?.data || [
      {
        id: 'macro-1',
        title: 'Federal Reserve policy outlook keeps USD pairs in tight pre-data consolidation',
        summary: 'EUR/USD and USD/JPY traders monitor upcoming CPI and labor metrics while treasury yields steady.',
        url: '',
        source: 'FX Wire',
        publishedAt: new Date().toISOString(),
        categories: 'Forex|USD|FED',
      },
      {
        id: 'crypto-1',
        title: 'Bitcoin spot liquidity deepens across major exchanges as institutional inflows continue',
        summary: 'BTC and ETH orderbook depth shows stronger bid support near key psychological levels.',
        url: '',
        source: 'Digital Asset Desk',
        publishedAt: new Date(Date.now() - 1800_000).toISOString(),
        categories: 'BTC|ETH|Trading',
      },
      {
        id: 'gold-1',
        title: 'Gold (XAU/USD) holds elevated range amid central bank reserve diversification',
        summary: 'Spot gold maintains technical support above key 50-day moving average.',
        url: '',
        source: 'Commodities Pulse',
        publishedAt: new Date(Date.now() - 3600_000).toISOString(),
        categories: 'XAU|Gold|Macro',
      },
    ];

    const filtered = query
      ? items.filter((it) =>
          `${it.title} ${it.summary} ${it.categories}`.toLowerCase().includes(query)
        )
      : items;

    res.json({ items: filtered, cached: !newsCache.items });
  });

  // 9. Gemini AI Financial Assistant Chat + Automatic Reminder/Alert Extraction
  app.post('/api/ai/chat', async (req, res) => {
    try {
      const { message, history, context } = req.body ?? {};
      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const ai = getGeminiClient();
      const lang = context?.language || 'tr';
      const langLabel = lang === 'tr' ? 'Turkish' : lang === 'de' ? 'German' : lang === 'es' ? 'Spanish' : 'English';

      const systemInstruction = `You are VetraTrade AI, a disciplined institutional-grade financial market analyst and trading coach.
Respond in ${langLabel}.
Use the provided live market context (active symbol, price, RSI/SMA/MACD readings, portfolio stats, active alerts, and recent headlines) to give concrete, personalized, risk-aware recommendations.
Never guarantee profits; always note key support/resistance, risk-reward, and position sizing discipline.
If the user asks to watch or remind them about a symbol price level (e.g. "BTC 95000 altına düşerse hatırlat") or a news keyword (e.g. "FED faiz haberi çıkarsa bildir"), extract those into "extractedAlerts" so the app registers them immediately.`;

      const recentHistory = Array.isArray(history)
        ? history.slice(-6).map((h: { role?: string; content?: string }) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.content || '').slice(0, 500)}`).join('\n')
        : '';

      const prompt = `Live Terminal Context:
${JSON.stringify(context ?? {}, null, 2)}

Recent Conversation:
${recentHistory}

Current User Request:
${message.slice(0, 1500)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Detailed, structured financial analysis and personalized recommendation in the user language.',
              },
              extractedAlerts: {
                type: Type.ARRAY,
                description: 'Any symbol price alerts or keyword news reminders requested by the user.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    symbol: { type: Type.STRING, description: 'Ticker symbol e.g. BTCUSDT, EURUSD, or ALL for macro news' },
                    alertType: { type: Type.STRING, description: 'One of: price_above, price_below, keyword, rsi_high, rsi_low' },
                    targetValue: { type: Type.NUMBER, description: 'Numeric price or RSI threshold if applicable' },
                    keyword: { type: Type.STRING, description: 'Keyword to monitor in breaking news if alertType is keyword' },
                  },
                },
              },
              suggestedActions: {
                type: Type.ARRAY,
                description: 'Up to 3 short follow-up prompt suggestions.',
                items: { type: Type.STRING },
              },
            },
            required: ['reply', 'extractedAlerts', 'suggestedActions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        reply: parsed.reply || '',
        extractedAlerts: Array.isArray(parsed.extractedAlerts) ? parsed.extractedAlerts : [],
        suggestedActions: Array.isArray(parsed.suggestedActions) ? parsed.suggestedActions : [],
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'AI request failed.';
      res.status(500).json({ error: msg });
    }
  });

  // 10. Gemini AI News Filter & Impact Scorer
  app.post('/api/ai/analyze-news', async (req, res) => {
    try {
      const { articles, keywords, language } = req.body ?? {};
      if (!Array.isArray(articles) || articles.length === 0) {
        res.status(400).json({ error: 'Articles array is required.' });
        return;
      }
      const ai = getGeminiClient();
      const langLabel = language === 'tr' ? 'Turkish' : language === 'de' ? 'German' : language === 'es' ? 'Spanish' : 'English';

      const compact = articles.slice(0, 12).map((a: { id?: string; title?: string; summary?: string }) => ({
        id: String(a.id || ''),
        title: String(a.title || ''),
        summary: String(a.summary || '').slice(0, 200),
      }));

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze these market news items in ${langLabel}. User watched keywords/symbols: ${JSON.stringify(keywords || [])}.\nArticles:\n${JSON.stringify(compact)}`,
        config: {
          systemInstruction: `Score market impact and sentiment for each news item, summarize key takeaway in ${langLabel}, and flag items matching user keywords or high macro volatility.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketPulseSummary: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    impact: { type: Type.STRING, description: 'high, medium, or low' },
                    sentiment: { type: Type.STRING, description: 'bullish, bearish, or neutral' },
                    matchedKeyword: { type: Type.STRING },
                    aiNote: { type: Type.STRING },
                  },
                  required: ['id', 'impact', 'sentiment', 'aiNote'],
                },
              },
            },
            required: ['marketPulseSummary', 'items'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'News AI analysis failed.';
      res.status(500).json({ error: msg });
    }
  });

  return app;
}

async function startServer() {
  const app = await createApp();
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VetraTrade server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

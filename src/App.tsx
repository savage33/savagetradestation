import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BatteryCharging,
  Bell,
  Bot,
  CandlestickChart,
  Cloud,
  CloudOff,
  Globe,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Minus,
  Moon,
  Plus,
  Shield,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  auth,
  deleteUserSubdoc,
  signInWithGoogle,
  signOutUser,
  subscribeUserSubcollection,
  updateUserProfileFields,
  upsertUserSubdoc,
} from './lib/firebase';
import { decryptE2EE, encryptE2EE, verifyTotpCode, type EncryptedBlob } from './lib/crypto';
import { calcRSI, calcSMA, type ScriptRunResult } from './lib/indicators';
import { cacheGet, cacheSet } from './lib/offlineCache';
import { t } from './lib/i18n';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import type {
  AchievementBadge,
  AlertType,
  AppLanguage,
  BinanceBalance,
  Candle,
  ChartDrawing,
  ChartType,
  CustomScript,
  IndicatorId,
  MarketAsset,
  MarketType,
  PriceAlert,
  Timeframe,
  TradeRecord,
  UserPreferences,
  VaultSecrets,
  WorkspaceState,
} from './types/trading';
import { TradingChart } from './components/TradingChart';
import { AIChatPanel } from './components/AIChatPanel';
import { ScriptEditorView } from './components/ScriptEditorView';
import { PortfolioBinanceView } from './components/PortfolioBinanceView';
import { AlertsNewsView } from './components/AlertsNewsView';
import { AchievementsReportsView } from './components/AchievementsReportsView';
import { SecurityMobileView } from './components/SecurityMobileView';
import { PWAInstallButton } from './components/PWAInstallButton';

type ActiveTab = 'charts' | 'portfolio' | 'scripts' | 'alerts' | 'reports' | 'security';

const INITIAL_ASSETS: MarketAsset[] = [
  { symbol: 'BTCUSDT', label: 'BTC / USDT', marketType: 'crypto', price: 96420, changePercent: 2.14, high24h: 97100, low24h: 94150, volume: 28450, precision: 2 },
  { symbol: 'ETHUSDT', label: 'ETH / USDT', marketType: 'crypto', price: 3420.5, changePercent: 1.62, high24h: 3480, low24h: 3340, volume: 192400, precision: 2 },
  { symbol: 'SOLUSDT', label: 'SOL / USDT', marketType: 'crypto', price: 238.4, changePercent: -0.84, high24h: 244.2, low24h: 232.1, volume: 4100200, precision: 2 },
  { symbol: 'BNBUSDT', label: 'BNB / USDT', marketType: 'crypto', price: 654.2, changePercent: 0.91, high24h: 662, low24h: 645, volume: 320100, precision: 2 },
  { symbol: 'XRPUSDT', label: 'XRP / USDT', marketType: 'crypto', price: 1.482, changePercent: 4.35, high24h: 1.52, low24h: 1.41, volume: 98500000, precision: 4 },
  { symbol: 'EURUSD', label: 'EUR / USD', marketType: 'forex', price: 1.0562, changePercent: 0.18, high24h: 1.0588, low24h: 1.0531, volume: 145000, precision: 5 },
  { symbol: 'GBPUSD', label: 'GBP / USD', marketType: 'forex', price: 1.2684, changePercent: -0.12, high24h: 1.2712, low24h: 1.2645, volume: 112000, precision: 5 },
  { symbol: 'USDJPY', label: 'USD / JPY', marketType: 'forex', price: 151.42, changePercent: 0.41, high24h: 151.95, low24h: 150.8, volume: 98000, precision: 3 },
  { symbol: 'USDTRY', label: 'USD / TRY', marketType: 'forex', price: 34.652, changePercent: 0.22, high24h: 34.71, low24h: 34.55, volume: 82000, precision: 4 },
  { symbol: 'XAUUSD', label: 'XAU / USD', marketType: 'forex', price: 2648.5, changePercent: 0.65, high24h: 2658.0, low24h: 2629.0, volume: 64000, precision: 2 },
];

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
const INDICATOR_LIST: IndicatorId[] = ['SMA20', 'SMA50', 'EMA12', 'EMA26', 'BB', 'VWAP', 'RSI', 'MACD', 'ATR'];

function generateFallbackCandles(spot: number, precision: number, interval: Timeframe, count = 180): Candle[] {
  const stepMap: Record<Timeframe, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800 };
  const step = stepMap[interval];
  const end = Math.floor(Date.now() / 1000 / step) * step;
  const out = new Array<Candle>(count);
  let px = spot;
  for (let i = count - 1; i >= 0; i--) {
    const t = end - (count - 1 - i) * step;
    const wave = Math.sin(i * 0.25) * 0.003 + Math.cos(i * 0.11) * 0.002;
    const close = Number(px.toFixed(precision));
    const open = Number((close / (1 + wave)).toFixed(precision));
    const high = Number((Math.max(open, close) * 1.0025).toFixed(precision));
    const low = Number((Math.min(open, close) * 0.9975).toFixed(precision));
    out[i] = { time: t, open, high, low, close, volume: Math.round(1500 + Math.abs(wave) * 120000) };
    px = open;
  }
  return out;
}

export default function App() {
  const isOnline = useOnlineStatus();

  // Auth & Cloud State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced'>('idle');

  // Navigation & UI Preferences
  const [activeTab, setActiveTab] = useState<ActiveTab>('charts');
  const [aiOpen, setAiOpen] = useState(false);
  const [prefs, setPrefs] = useState<UserPreferences>({
    theme: 'dark',
    language: 'tr',
    batterySaver: false,
    compactLayout: false,
    upColor: '#10B981',
    downColor: '#EF4444',
    showGrid: true,
    notifyBrowser: true,
    notifySound: true,
  });

  // Market & Chart State
  const [assets, setAssets] = useState<MarketAsset[]>(INITIAL_ASSETS);
  const [marketFilter, setMarketFilter] = useState<'all' | MarketType>('all');
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [chartType, setChartType] = useState<ChartType>('candlestick');
  const [indicators, setIndicators] = useState<IndicatorId[]>(['SMA20', 'RSI']);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [feedSource, setFeedSource] = useState<'live' | 'cached'>('live');
  const [drawingMode, setDrawingMode] = useState(false);
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [notes, setNotes] = useState('');
  const [workspaces, setWorkspaces] = useState<WorkspaceState[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('ws_primary');

  // Scripts, Alerts, Trades, Vault, Badges
  const [scripts, setScripts] = useState<CustomScript[]>([]);
  const [scriptResult, setScriptResult] = useState<ScriptRunResult | null>(null);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [badges, setBadges] = useState<AchievementBadge[]>([]);
  const [paperBalances, setPaperBalances] = useState<BinanceBalance[]>([
    { asset: 'USDT', free: '10000.00', locked: '0.00' },
    { asset: 'BTC', free: '0.1250', locked: '0.00' },
    { asset: 'ETH', free: '1.8500', locked: '0.00' },
  ]);

  // E2EE & 2FA State
  const [vaultPassphrase, setVaultPassphrase] = useState<string | null>(null);
  const [vaultBlob, setVaultBlob] = useState<(EncryptedBlob & { totpEnabled?: boolean }) | null>(null);
  const [vaultSecrets, setVaultSecrets] = useState<VaultSecrets>({});
  const [totpChallengeOpen, setTotpChallengeOpen] = useState(false);
  const [totpInput, setTotpInput] = useState('');
  const [totpError, setTotpError] = useState('');
  const [pending2faAction, setPending2faAction] = useState<(() => void) | null>(null);

  // Toast Notification Banner
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.symbol === activeSymbol) || assets[0],
    [assets, activeSymbol]
  );

  // Apply Dark Mode & Battery Saver classes to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');

    if (prefs.batterySaver) root.classList.add('battery-saver');
    else root.classList.remove('battery-saver');
  }, [prefs.theme, prefs.batterySaver]);

  // Load locally cached state on mount for instant offline readiness
  useEffect(() => {
    void (async () => {
      const savedPrefs = await cacheGet<UserPreferences>('user_prefs');
      if (savedPrefs?.value) setPrefs((p) => ({ ...p, ...savedPrefs.value }));
      const savedTrades = await cacheGet<TradeRecord[]>('local_trades');
      if (savedTrades?.value) setTrades(savedTrades.value);
      const savedAlerts = await cacheGet<PriceAlert[]>('local_alerts');
      if (savedAlerts?.value) setAlerts(savedAlerts.value);
      const savedScripts = await cacheGet<CustomScript[]>('local_scripts');
      if (savedScripts?.value) setScripts(savedScripts.value);
      const savedWs = await cacheGet<WorkspaceState>('ws_primary');
      if (savedWs?.value) {
        setActiveSymbol(savedWs.value.symbol);
        setTimeframe(savedWs.value.timeframe);
        setChartType(savedWs.value.chartType);
        setIndicators(savedWs.value.indicators);
        setDrawings(savedWs.value.drawings || []);
        setNotes(savedWs.value.notes || '');
      }
    })();
  }, []);

  const showNotification = useCallback(
    (title: string, body: string) => {
      setToast({ title, body });
      setTimeout(() => setToast(null), 5500);
      if (prefs.notifyBrowser && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, { body, icon: '/pwa-192x192.png' });
        } catch {
          // Ignore mobile browser context restrictions
        }
      }
    },
    [prefs.notifyBrowser]
  );

  const unlockBadge = useCallback(
    async (badgeKey: string) => {
      setBadges((prev) => {
        if (prev.some((b) => b.key === badgeKey && b.unlocked)) return prev;
        const next = prev.filter((b) => b.key !== badgeKey);
        next.push({ key: badgeKey, progress: 100, unlocked: true, unlockedAt: Date.now() });
        return next;
      });
      if (user) {
        await upsertUserSubdoc(user.uid, 'achievements', badgeKey, {
          badgeKey,
          progress: 100,
          unlocked: true,
        });
      }
    },
    [user]
  );

  // Firebase Auth listener & Firestore Subscriptions
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;

    const unsubWs = subscribeUserSubcollection(user.uid, 'workspaces', (rows) => {
      const parsed: WorkspaceState[] = rows.map((r) => ({
        id: r.id,
        name: String(r.name || 'Ana Çalışma'),
        symbol: String(r.symbol || 'BTCUSDT'),
        marketType: (r.marketType as MarketType) || 'crypto',
        timeframe: (r.timeframe as Timeframe) || '1h',
        chartType: (r.chartType as ChartType) || 'candlestick',
        indicators: Array.isArray(r.indicators) ? (r.indicators as IndicatorId[]) : ['SMA20', 'RSI'],
        drawings: typeof r.drawingsJson === 'string' ? JSON.parse(r.drawingsJson) : [],
        notes: typeof r.encryptedNotes === 'string' ? r.encryptedNotes : '',
        updatedAt: Date.now(),
      }));
      setWorkspaces(parsed);
    });

    const unsubScripts = subscribeUserSubcollection(user.uid, 'scripts', (rows) => {
      setScripts(
        rows.map((r) => ({
          id: r.id,
          title: String(r.title || 'Script'),
          code: String(r.code || ''),
          isEncrypted: Boolean(r.isEncrypted),
          isActive: Boolean(r.isActive),
          updatedAt: Date.now(),
        }))
      );
    });

    const unsubAlerts = subscribeUserSubcollection(user.uid, 'alerts', (rows) => {
      setAlerts(
        rows.map((r) => ({
          id: r.id,
          symbol: String(r.symbol || 'BTCUSDT'),
          alertType: (r.alertType as AlertType) || 'price_above',
          targetValue: typeof r.targetValue === 'number' ? r.targetValue : undefined,
          keyword: typeof r.keyword === 'string' ? r.keyword : undefined,
          isActive: Boolean(r.isActive),
          notifyPush: Boolean(r.notifyPush),
          triggeredCount: Number(r.triggeredCount || 0),
          createdAt: Date.now(),
        }))
      );
    });

    const unsubTrades = subscribeUserSubcollection(user.uid, 'trades', (rows) => {
      setTrades(
        rows.map((r) => ({
          id: r.id,
          symbol: String(r.symbol || 'BTCUSDT'),
          side: (r.side as 'BUY' | 'SELL') || 'BUY',
          orderType: (r.orderType as 'MARKET' | 'LIMIT') || 'MARKET',
          quantity: Number(r.quantity || 0),
          price: Number(r.price || 0),
          total: Number(r.total || 0),
          pnl: Number(r.pnl || 0),
          mode: (r.mode as TradeRecord['mode']) || 'paper',
          createdAt: Date.now(),
        }))
      );
    });

    const unsubVault = subscribeUserSubcollection(user.uid, 'vault', (rows) => {
      if (rows[0]) {
        setVaultBlob({
          salt: String(rows[0].salt || ''),
          iv: String(rows[0].iv || ''),
          ciphertext: String(rows[0].ciphertext || ''),
          totpEnabled: Boolean(rows[0].totpEnabled),
        });
      }
    });

    const unsubBadges = subscribeUserSubcollection(user.uid, 'achievements', (rows) => {
      setBadges(
        rows.map((r) => ({
          key: String(r.badgeKey || r.id),
          progress: Number(r.progress || 0),
          unlocked: Boolean(r.unlocked),
        }))
      );
    });

    return () => {
      unsubWs();
      unsubScripts();
      unsubAlerts();
      unsubTrades();
      unsubVault();
      unsubBadges();
    };
  }, [authReady, user]);

  // Fetch Historical Klines + Cache Offline + Subscribe Live Binance WebSocket
  useEffect(() => {
    let cancelled = false;
    const cacheKey = `candles_${activeSymbol}_${timeframe}`;
    const isCrypto = activeAsset.marketType === 'crypto';

    const loadCandles = async () => {
      if (isOnline) {
        try {
          const endpoint = isCrypto
            ? `/api/binance/klines?symbol=${encodeURIComponent(activeSymbol)}&interval=${timeframe}&limit=240`
            : `/api/forex/klines?symbol=${encodeURIComponent(activeSymbol)}&interval=${timeframe}&limit=240`;
          const res = await fetch(endpoint);
          if (res.ok && !cancelled) {
            const data = (await res.json()) as { candles?: Candle[] };
            if (data.candles && data.candles.length > 0) {
              setCandles(data.candles);
              setFeedSource('live');
              await cacheSet(cacheKey, data.candles);
              return;
            }
          }
        } catch {
          // Fallback to IndexedDB cache below
        }
      }

      const cached = await cacheGet<Candle[]>(cacheKey);
      if (!cancelled && cached?.value && cached.value.length > 0) {
        setCandles(cached.value);
        setFeedSource('cached');
      } else if (!cancelled) {
        const fb = generateFallbackCandles(activeAsset.price, activeAsset.precision, timeframe);
        setCandles(fb);
        setFeedSource('cached');
      }
    };

    void loadCandles();

    // Live Binance WebSocket for Crypto
    let ws: WebSocket | null = null;
    let lastPaint = 0;
    const minPaintGap = prefs.batterySaver ? 1200 : 150;

    if (isCrypto && isOnline) {
      try {
        ws = new WebSocket(`wss://stream.binance.com:9443/ws/${activeSymbol.toLowerCase()}@kline_${timeframe}`);
        ws.onmessage = (evt) => {
          const now = Date.now();
          if (now - lastPaint < minPaintGap) return;
          lastPaint = now;
          try {
            const msg = JSON.parse(evt.data) as {
              k?: { t: number; o: string; h: string; l: string; c: string; v: string };
            };
            if (!msg.k) return;
            const bar: Candle = {
              time: Math.floor(msg.k.t / 1000),
              open: Number(msg.k.o),
              high: Number(msg.k.h),
              low: Number(msg.k.l),
              close: Number(msg.k.c),
              volume: Number(msg.k.v),
            };
            setCandles((prev) => {
              if (prev.length === 0) return [bar];
              const last = prev[prev.length - 1];
              if (last.time === bar.time) return [...prev.slice(0, -1), bar];
              if (bar.time > last.time) return [...prev.slice(-239), bar];
              return prev;
            });
            setAssets((prev) =>
              prev.map((a) => (a.symbol === activeSymbol ? { ...a, price: bar.close } : a))
            );
            setFeedSource('live');
          } catch {
            // ignore parse glitch
          }
        };
      } catch {
        // WebSocket unsupported/blocked
      }
    }

    return () => {
      cancelled = true;
      if (ws) ws.close();
    };
  }, [activeSymbol, timeframe, activeAsset.marketType, isOnline, prefs.batterySaver]);

  // Periodic Watchlist Ticker Updates (Binance + Forex)
  useEffect(() => {
    if (!isOnline) return;
    const refreshTickers = async () => {
      try {
        const [bnRes, fxRes] = await Promise.all([
          fetch('/api/binance/ticker?symbols=BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT'),
          fetch('/api/forex/rates'),
        ]);
        if (bnRes.ok) {
          const bnData = (await bnRes.json()) as {
            tickers?: Array<{ symbol: string; lastPrice: string; priceChangePercent: string; highPrice: string; lowPrice: string; volume: string }>;
          };
          if (bnData.tickers) {
            const map = new Map(bnData.tickers.map((x) => [x.symbol, x]));
            setAssets((prev) =>
              prev.map((a) => {
                const tick = map.get(a.symbol);
                if (!tick) return a;
                return {
                  ...a,
                  price: Number(tick.lastPrice),
                  changePercent: Number(tick.priceChangePercent),
                  high24h: Number(tick.highPrice),
                  low24h: Number(tick.lowPrice),
                  volume: Number(tick.volume),
                };
              })
            );
          }
        }
        if (fxRes.ok) {
          const fxData = (await fxRes.json()) as { rates?: Record<string, number> };
          if (fxData.rates) {
            setAssets((prev) =>
              prev.map((a) => {
                const spot = fxData.rates?.[a.symbol];
                return spot ? { ...a, price: spot } : a;
              })
            );
          }
        }
      } catch {
        // stay on cached values
      }
    };

    void refreshTickers();
    const timer = setInterval(refreshTickers, prefs.batterySaver ? 30_000 : 12_000);
    return () => clearInterval(timer);
  }, [isOnline, prefs.batterySaver]);

  // Real-Time Price & RSI Alert Monitor
  const triggeredCooldownRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (alerts.length === 0) return;
    const rsiPts = calcRSI(candles, 14);
    const currentRsi = rsiPts.at(-1)?.value;
    const assetMap = new Map(assets.map((a) => [a.symbol, a.price]));
    const now = Date.now();

    for (const al of alerts) {
      if (!al.isActive || al.alertType === 'keyword') continue;
      const lastFired = triggeredCooldownRef.current.get(al.id) || 0;
      if (now - lastFired < 60_000) continue;

      const px = assetMap.get(al.symbol);
      let fired = false;
      let msg = '';

      if (al.alertType === 'price_above' && px !== undefined && al.targetValue !== undefined && px >= al.targetValue) {
        fired = true;
        msg = `${al.symbol} fiyatı ${al.targetValue} hedefinin üzerine çıktı (${px}).`;
      } else if (al.alertType === 'price_below' && px !== undefined && al.targetValue !== undefined && px <= al.targetValue) {
        fired = true;
        msg = `${al.symbol} fiyatı ${al.targetValue} seviyesinin altına düştü (${px}).`;
      } else if (al.alertType === 'rsi_high' && al.symbol === activeSymbol && currentRsi !== undefined && currentRsi >= (al.targetValue ?? 70)) {
        fired = true;
        msg = `${al.symbol} RSI(14) aşırı alım bölgesinde: ${currentRsi.toFixed(1)}`;
      } else if (al.alertType === 'rsi_low' && al.symbol === activeSymbol && currentRsi !== undefined && currentRsi <= (al.targetValue ?? 30)) {
        fired = true;
        msg = `${al.symbol} RSI(14) aşırı satım bölgesinde: ${currentRsi.toFixed(1)}`;
      }

      if (fired) {
        triggeredCooldownRef.current.set(al.id, now);
        showNotification(`Fiyat Alarmı: ${al.symbol}`, msg);
        setAlerts((prev) =>
          prev.map((x) => (x.id === al.id ? { ...x, triggeredCount: x.triggeredCount + 1 } : x))
        );
      }
    }
  }, [assets, candles, alerts, activeSymbol, showNotification]);

  // Debounced Cloud Auto-Backup for Active Workspace
  const saveWorkspaceNow = useCallback(
    async (customName?: string) => {
      const wsPayload: WorkspaceState = {
        id: activeWorkspaceId,
        name: customName || workspaces.find((w) => w.id === activeWorkspaceId)?.name || 'Ana Analiz',
        symbol: activeSymbol,
        marketType: activeAsset.marketType,
        timeframe,
        chartType,
        indicators,
        drawings,
        notes,
        updatedAt: Date.now(),
      };
      await cacheSet('ws_primary', wsPayload);

      if (user) {
        setSyncState('syncing');
        try {
          let storedNotes = notes.slice(0, 19000);
          if (vaultPassphrase && notes.trim()) {
            const enc = await encryptE2EE(notes, vaultPassphrase);
            storedNotes = `E2EE:${JSON.stringify(enc)}`;
          }
          await upsertUserSubdoc(user.uid, 'workspaces', activeWorkspaceId, {
            name: wsPayload.name,
            symbol: wsPayload.symbol,
            marketType: wsPayload.marketType,
            timeframe: wsPayload.timeframe,
            chartType: wsPayload.chartType,
            indicators: wsPayload.indicators.slice(0, 12),
            drawingsJson: JSON.stringify(wsPayload.drawings).slice(0, 19000),
            encryptedNotes: storedNotes,
          });
          setSyncState('synced');
          void unlockBadge('first_workspace');
        } catch {
          setSyncState('idle');
        }
      }
    },
    [activeWorkspaceId, activeSymbol, activeAsset.marketType, timeframe, chartType, indicators, drawings, notes, user, vaultPassphrase, workspaces, unlockBadge]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void saveWorkspaceNow();
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeSymbol, timeframe, chartType, indicators, drawings, notes]);

  // Handlers
  const handleUpdatePreferences = async (patch: Partial<UserPreferences>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await cacheSet('user_prefs', next);
    if (user) {
      await updateUserProfileFields(user.uid, {
        language: next.language,
        theme: next.theme,
        batterySaver: next.batterySaver,
      });
    }
  };

  const handleToggleIndicator = (ind: IndicatorId) => {
    setIndicators((prev) =>
      prev.includes(ind) ? prev.filter((x) => x !== ind) : prev.length < 12 ? [...prev, ind] : prev
    );
  };

  const handleAddDrawing = (price: number) => {
    setDrawings((prev) => [
      ...prev,
      { id: `ln_${Date.now()}`, type: 'horizontal_line', price, label: 'Destek/Direnç', color: '#F59E0B' },
    ]);
    setDrawingMode(false);
  };

  const handleSaveScript = async (sc: CustomScript) => {
    let codeToStore = sc.code;
    if (sc.isEncrypted && vaultPassphrase) {
      const enc = await encryptE2EE(sc.code, vaultPassphrase);
      codeToStore = `E2EE:${JSON.stringify(enc)}`;
    }
    const updated = [sc, ...scripts.filter((x) => x.id !== sc.id)];
    setScripts(updated);
    await cacheSet('local_scripts', updated);
    if (user) {
      await upsertUserSubdoc(user.uid, 'scripts', sc.id, {
        title: sc.title,
        code: codeToStore.slice(0, 29000),
        isEncrypted: sc.isEncrypted,
        isActive: sc.isActive,
      });
    }
    void unlockBadge('custom_script');
  };

  const handleDeleteScript = async (id: string) => {
    const next = scripts.filter((x) => x.id !== id);
    setScripts(next);
    await cacheSet('local_scripts', next);
    if (user) await deleteUserSubdoc(user.uid, 'scripts', id);
  };

  const handleCreateAlert = async (al: Omit<PriceAlert, 'id' | 'triggeredCount' | 'createdAt'>) => {
    const item: PriceAlert = {
      ...al,
      id: `al_${Date.now()}`,
      triggeredCount: 0,
      createdAt: Date.now(),
    };
    const next = [item, ...alerts];
    setAlerts(next);
    await cacheSet('local_alerts', next);
    if (user) {
      await upsertUserSubdoc(user.uid, 'alerts', item.id, {
        symbol: item.symbol,
        alertType: item.alertType,
        ...(item.targetValue !== undefined ? { targetValue: item.targetValue } : {}),
        ...(item.keyword ? { keyword: item.keyword } : {}),
        isActive: item.isActive,
        notifyPush: item.notifyPush,
        triggeredCount: 0,
      });
    }
    void unlockBadge('risk_guardian');
    showNotification('Alarm Kaydedildi', `${item.symbol} için alarm aktif edildi.`);
  };

  const handleToggleAlert = async (id: string) => {
    const target = alerts.find((a) => a.id === id);
    if (!target) return;
    const nextActive = !target.isActive;
    const next = alerts.map((a) => (a.id === id ? { ...a, isActive: nextActive } : a));
    setAlerts(next);
    await cacheSet('local_alerts', next);
    if (user) {
      await upsertUserSubdoc(user.uid, 'alerts', id, { isActive: nextActive });
    }
  };

  const handleDeleteAlert = async (id: string) => {
    const next = alerts.filter((a) => a.id !== id);
    setAlerts(next);
    await cacheSet('local_alerts', next);
    if (user) await deleteUserSubdoc(user.uid, 'alerts', id);
  };

  const handleExecuteTrade = async (tr: Omit<TradeRecord, 'id' | 'createdAt'>) => {
    const item: TradeRecord = {
      ...tr,
      id: `tr_${Date.now()}`,
      createdAt: Date.now(),
    };
    const next = [item, ...trades];
    setTrades(next);
    await cacheSet('local_trades', next);

    // Update paper balance simulation
    if (tr.mode === 'paper') {
      setPaperBalances((prev) =>
        prev.map((b) => {
          if (b.asset === 'USDT') {
            const cur = Number(b.free);
            const delta = tr.side === 'BUY' ? -tr.total : tr.total;
            return { ...b, free: Math.max(0, cur + delta).toFixed(2) };
          }
          return b;
        })
      );
    }

    if (user) {
      await upsertUserSubdoc(user.uid, 'trades', item.id, {
        symbol: item.symbol,
        side: item.side,
        orderType: item.orderType,
        quantity: item.quantity,
        price: item.price,
        total: item.total,
        pnl: item.pnl,
        mode: item.mode,
      });
    }
    void unlockBadge('first_trade');
  };

  // E2EE Vault & 2FA Handlers
  const persistVault = async (pass: string, nextSecrets: VaultSecrets, totpFlag: boolean) => {
    const enc = await encryptE2EE(JSON.stringify(nextSecrets), pass);
    setVaultBlob({ ...enc, totpEnabled: totpFlag });
    if (user) {
      await upsertUserSubdoc(user.uid, 'vault', 'primary', {
        salt: enc.salt,
        iv: enc.iv,
        ciphertext: enc.ciphertext,
        totpEnabled: totpFlag,
      });
      await updateUserProfileFields(user.uid, {
        e2eeEnabled: true,
        twoFactorEnabled: totpFlag,
      });
    }
    void unlockBadge('vault_e2ee');
  };

  const handleSetupOrUnlockVault = async (pass: string): Promise<boolean> => {
    if (vaultBlob && vaultBlob.ciphertext) {
      try {
        const plain = await decryptE2EE(vaultBlob, pass);
        const parsed = JSON.parse(plain) as VaultSecrets;
        setVaultSecrets(parsed);
        setVaultPassphrase(pass);
        return true;
      } catch {
        return false;
      }
    } else {
      setVaultPassphrase(pass);
      await persistVault(pass, vaultSecrets, Boolean(vaultSecrets.totpSecret));
      return true;
    }
  };

  const handleSaveBinanceCreds = async (creds: { apiKey: string; apiSecret: string; network: 'live' | 'testnet' }) => {
    const nextSecrets: VaultSecrets = {
      ...vaultSecrets,
      binanceApiKey: creds.apiKey,
      binanceApiSecret: creds.apiSecret,
      binanceNetwork: creds.network,
    };
    const saveAction = async () => {
      setVaultSecrets(nextSecrets);
      if (vaultPassphrase) {
        await persistVault(vaultPassphrase, nextSecrets, Boolean(nextSecrets.totpSecret));
      }
      showNotification('Binance API Kasası', 'API anahtarlarınız E2EE şifreli olarak kaydedildi.');
    };

    if (vaultSecrets.totpSecret) {
      setPending2faAction(() => () => void saveAction());
      setTotpChallengeOpen(true);
    } else {
      await saveAction();
    }
  };

  const handleEnableTotp = async (secret: string, backupCodes: string[]) => {
    const nextSecrets: VaultSecrets = { ...vaultSecrets, totpSecret: secret, backupCodes };
    setVaultSecrets(nextSecrets);
    const activePass = vaultPassphrase || 'vetratrade_default_local_key';
    if (!vaultPassphrase) setVaultPassphrase(activePass);
    await persistVault(activePass, nextSecrets, true);
    void unlockBadge('mfa_shield');
  };

  const handleDisableTotp = async () => {
    const nextSecrets: VaultSecrets = { ...vaultSecrets, totpSecret: undefined, backupCodes: undefined };
    setVaultSecrets(nextSecrets);
    if (vaultPassphrase) {
      await persistVault(vaultPassphrase, nextSecrets, false);
    }
  };

  const verify2faChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultSecrets.totpSecret) return;
    const ok =
      (await verifyTotpCode(vaultSecrets.totpSecret, totpInput)) ||
      (vaultSecrets.backupCodes?.includes(totpInput.trim().toUpperCase()) ?? false);
    if (!ok) {
      setTotpError('Doğrulama kodu geçersiz.');
      return;
    }
    setTotpError('');
    setTotpInput('');
    setTotpChallengeOpen(false);
    pending2faAction?.();
    setPending2faAction(null);
  };

  const currentRsi = useMemo(() => calcRSI(candles, 14).at(-1)?.value, [candles]);
  const currentSma20 = useMemo(() => calcSMA(candles, 20).at(-1)?.value, [candles]);
  const netPnl = useMemo(() => trades.reduce((acc, tr) => acc + tr.pnl, 0), [trades]);
  const winRate = useMemo(() => {
    const closed = trades.filter((tr) => tr.pnl !== 0);
    if (closed.length === 0) return 0;
    return Number(((closed.filter((tr) => tr.pnl > 0).length / closed.length) * 100).toFixed(1));
  }, [trades]);

  const filteredAssets = assets.filter((a) => marketFilter === 'all' || a.marketType === marketFilter);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0D131F]/95 backdrop-blur flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          onClick={() => setActiveTab('charts')}
          className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          {t(prefs.language, 'brand')}
        </button>

        {/* Zone 2: 5 Concise Single-Line Navigation Links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              ['charts', t(prefs.language, 'navCharts')],
              ['portfolio', t(prefs.language, 'navPortfolio')],
              ['scripts', t(prefs.language, 'navScripts')],
              ['alerts', t(prefs.language, 'navAlerts')],
              ['reports', t(prefs.language, 'navStats')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                activeTab === id
                  ? 'border-sky-500 text-sky-600 dark:text-sky-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 Primary Action (Google Auth / Account) */}
        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setActiveTab('security')}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5 text-emerald-500" />
                <span className="max-w-[120px] truncate">{user.displayName || user.email}</span>
              </button>
              <button
                onClick={() => void signOutUser()}
                title={t(prefs.language, 'signOut')}
                className="p-2 rounded-lg text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => void signInWithGoogle()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              {t(prefs.language, 'signInGoogle')}
            </button>
          )}
        </div>
      </header>

      {/* Mobile Nav Bar (Single-row horizontal scroll on small screens) */}
      <div className="flex md:hidden items-center gap-4 px-4 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto text-xs font-medium bg-white dark:bg-[#0D131F]">
        {(
          [
            ['charts', t(prefs.language, 'navCharts')],
            ['portfolio', t(prefs.language, 'navPortfolio')],
            ['scripts', t(prefs.language, 'navScripts')],
            ['alerts', t(prefs.language, 'navAlerts')],
            ['reports', t(prefs.language, 'navStats')],
            ['security', t(prefs.language, 'navSecurity')],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`whitespace-nowrap shrink-0 pb-1 border-b-2 ${
              activeTab === id ? 'border-sky-500 text-sky-500' : 'border-transparent text-slate-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Workspace Utility Bar (Below Top Bar) */}
      <div className="px-4 lg:px-6 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={() => setActiveTab('security')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition-colors whitespace-nowrap ${
              activeTab === 'security'
                ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {t(prefs.language, 'navSecurity')}
          </button>

          <button
            onClick={() => void handleUpdatePreferences({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {prefs.theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            {prefs.theme === 'dark' ? t(prefs.language, 'lightMode') : t(prefs.language, 'darkMode')}
          </button>

          <button
            onClick={() => void handleUpdatePreferences({ batterySaver: !prefs.batterySaver })}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border whitespace-nowrap ${
              prefs.batterySaver
                ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <BatteryCharging className="w-3.5 h-3.5" />
            {t(prefs.language, 'lowBattery')}
          </button>

          <div className="flex items-center gap-1 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1">
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={prefs.language}
              onChange={(e) => void handleUpdatePreferences({ language: e.target.value as AppLanguage })}
              className="bg-transparent text-xs focus:outline-none"
            >
              <option value="tr" className="dark:bg-slate-900">TR</option>
              <option value="en" className="dark:bg-slate-900">EN</option>
              <option value="de" className="dark:bg-slate-900">DE</option>
              <option value="es" className="dark:bg-slate-900">ES</option>
            </select>
          </div>

          <PWAInstallButton onOpenMobileCenter={() => setActiveTab('security')} />
        </div>

        <div className="flex items-center gap-3">
          <span className="text-slate-500 flex items-center gap-1.5 whitespace-nowrap">
            {isOnline ? <Cloud className="w-3.5 h-3.5 text-emerald-500" /> : <CloudOff className="w-3.5 h-3.5 text-amber-500" />}
            {!isOnline
              ? 'Çevrimdışı Önbellek'
              : syncState === 'syncing'
              ? t(prefs.language, 'syncing')
              : syncState === 'synced'
              ? t(prefs.language, 'synced')
              : user
              ? 'Bulut Hazır'
              : 'Yerel Önbellek'}
          </span>

          <button
            onClick={() => setAiOpen((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white font-medium whitespace-nowrap"
          >
            <Bot className="w-3.5 h-3.5" />
            {t(prefs.language, 'aiAssistant')}
          </button>
        </div>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="px-4 py-1.5 bg-amber-500/15 border-b border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-medium text-center">
          {t(prefs.language, 'offlineBanner')}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-4 lg:p-5 max-w-[1600px] w-full mx-auto">
        {activeTab === 'charts' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Watchlist Sidebar */}
            <aside className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{t(prefs.language, 'watchlist')}</h2>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs">
                  {(['all', 'crypto', 'forex'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setMarketFilter(f)}
                      className={`px-2 py-1 rounded-md font-medium transition-colors ${
                        marketFilter === f
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      {f === 'all' ? 'Tümü' : f === 'crypto' ? t(prefs.language, 'crypto') : t(prefs.language, 'forex')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[360px] overflow-y-auto">
                {filteredAssets.map((item) => {
                  const selected = item.symbol === activeSymbol;
                  return (
                    <button
                      key={item.symbol}
                      onClick={() => setActiveSymbol(item.symbol)}
                      className={`w-full py-2.5 px-2 flex items-center justify-between text-left rounded-lg transition-colors ${
                        selected ? 'bg-sky-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{item.label}</div>
                        <div className="text-[11px] text-slate-500 uppercase">{item.marketType}</div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xs font-semibold">{item.price.toFixed(item.precision)}</div>
                        <div className={`text-[11px] ${item.changePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {item.changePercent >= 0 ? '+' : ''}{item.changePercent.toFixed(2)}%
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Cloud Workspaces Switcher & Encrypted Analysis Notes */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-sky-500" />
                    {t(prefs.language, 'workspaceContinue')}
                  </span>
                  <button
                    onClick={() => {
                      const newId = `ws_${Date.now()}`;
                      setActiveWorkspaceId(newId);
                      void saveWorkspaceNow(`${activeSymbol} Analizi`);
                    }}
                    className="text-xs text-sky-500 hover:underline flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" /> Yeni
                  </button>
                </div>

                {workspaces.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {workspaces.slice(0, 4).map((w) => (
                      <button
                        key={w.id}
                        onClick={async () => {
                          setActiveWorkspaceId(w.id);
                          setActiveSymbol(w.symbol);
                          setTimeframe(w.timeframe);
                          setChartType(w.chartType);
                          setIndicators(w.indicators);
                          setDrawings(w.drawings);
                          if (w.notes.startsWith('E2EE:') && vaultPassphrase) {
                            try {
                              const dec = await decryptE2EE(JSON.parse(w.notes.slice(5)), vaultPassphrase);
                              setNotes(dec);
                            } catch {
                              setNotes('');
                            }
                          } else if (!w.notes.startsWith('E2EE:')) {
                            setNotes(w.notes);
                          }
                        }}
                        className={`px-2 py-1 rounded text-[11px] border ${
                          activeWorkspaceId === w.id
                            ? 'border-sky-500 text-sky-500 bg-sky-500/10'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        {w.symbol} ({w.timeframe})
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <label className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span className="flex items-center gap-1">
                      {vaultPassphrase && <Lock className="w-3 h-3 text-emerald-500" />}
                      {t(prefs.language, 'analysisNotes')}
                    </span>
                    <button onClick={() => void saveWorkspaceNow()} className="text-sky-500 hover:underline">
                      Kaydet
                    </button>
                  </label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Destek/direnç gözlemleriniz otomatik buluta yedeklenir..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-2 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            </aside>

            {/* Primary Chart Viewport */}
            <section className="lg:col-span-9 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5 flex flex-col gap-3">
              {/* Chart Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-bold font-mono">{activeAsset.label}</span>
                      <span className="text-base font-bold font-mono tabular-nums">
                        {activeAsset.price.toFixed(activeAsset.precision)}
                      </span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          activeAsset.changePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {activeAsset.changePercent >= 0 ? '+' : ''}
                        {activeAsset.changePercent.toFixed(2)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2">
                      <span>{feedSource === 'live' ? t(prefs.language, 'liveFeed') : t(prefs.language, 'cachedFeed')}</span>
                      <span aria-hidden="true">·</span>
                      <span>24s Y: {activeAsset.high24h}</span>
                      <span aria-hidden="true">·</span>
                      <span>24s D: {activeAsset.low24h}</span>
                    </div>
                  </div>
                </div>

                {/* Timeframes & Chart Controls */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900">
                    {TIMEFRAMES.map((tf) => (
                      <button
                        key={tf}
                        onClick={() => setTimeframe(tf)}
                        className={`px-2 py-1 text-xs font-mono rounded-md transition-colors ${
                          timeframe === tf
                            ? 'bg-white dark:bg-slate-800 text-sky-500 font-semibold shadow-sm'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>

                  <select
                    value={chartType}
                    onChange={(e) => setChartType(e.target.value as ChartType)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-transparent px-2 py-1 text-xs"
                  >
                    <option value="candlestick" className="dark:bg-slate-900">Mum (Candle)</option>
                    <option value="hollow" className="dark:bg-slate-900">Boş Mum</option>
                    <option value="line" className="dark:bg-slate-900">Çizgi</option>
                    <option value="area" className="dark:bg-slate-900">Alan</option>
                  </select>

                  <button
                    onClick={() => setDrawingMode((v) => !v)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium ${
                      drawingMode
                        ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                    Seviye Çiz
                  </button>

                  {drawings.length > 0 && (
                    <button
                      onClick={() => setDrawings([])}
                      title={t(prefs.language, 'clearDrawings')}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Technical Indicators Selector */}
              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <span className="text-slate-500 mr-1 flex items-center gap-1">
                  <CandlestickChart className="w-3.5 h-3.5" />
                  {t(prefs.language, 'indicators')}:
                </span>
                {INDICATOR_LIST.map((ind) => {
                  const active = indicators.includes(ind);
                  return (
                    <button
                      key={ind}
                      onClick={() => handleToggleIndicator(ind)}
                      className={`px-2 py-1 rounded-md font-mono text-[11px] border transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-500/10 text-sky-500 font-medium'
                          : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {ind}
                    </button>
                  );
                })}
                {scriptResult && !scriptResult.error && (
                  <button
                    onClick={() => setScriptResult(null)}
                    className="ml-auto text-xs text-purple-500 hover:underline"
                  >
                    Özel Script Katmanını Kaldır
                  </button>
                )}
              </div>

              {/* Chart Canvas */}
              <div className="flex-1 min-h-[480px] rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
                <TradingChart
                  candles={candles}
                  symbol={activeSymbol}
                  precision={activeAsset.precision}
                  chartType={chartType}
                  indicators={indicators}
                  drawings={drawings}
                  scriptResult={scriptResult}
                  theme={prefs.theme}
                  upColor={prefs.upColor}
                  downColor={prefs.downColor}
                  showGrid={prefs.showGrid}
                  drawingMode={drawingMode}
                  onAddDrawing={handleAddDrawing}
                />
              </div>

              {/* Quick Action Strip under Chart */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('portfolio')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                  >
                    {activeSymbol} Alım / Satım Yap
                  </button>
                  <button
                    onClick={() => setActiveTab('alerts')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    <Bell className="w-3.5 h-3.5 text-amber-500" />
                    Fiyat Alarmı Kur
                  </button>
                  <button
                    onClick={() => setActiveTab('scripts')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    Script Editörü
                  </button>
                </div>
                <div className="text-slate-500 font-mono tabular-nums">
                  {currentRsi !== undefined && `RSI(14): ${currentRsi.toFixed(1)}`}
                  {currentSma20 !== undefined && ` · SMA(20): ${currentSma20.toFixed(activeAsset.precision)}`}
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'portfolio' && (
          <PortfolioBinanceView
            language={prefs.language}
            activeSymbol={activeSymbol}
            activePrice={activeAsset.price}
            trades={trades}
            binanceCredentials={
              vaultSecrets.binanceApiKey && vaultSecrets.binanceApiSecret
                ? {
                    apiKey: vaultSecrets.binanceApiKey,
                    apiSecret: vaultSecrets.binanceApiSecret,
                    network: vaultSecrets.binanceNetwork || 'testnet',
                  }
                : null
            }
            paperBalances={paperBalances}
            onSaveBinanceCredentials={(c) => void handleSaveBinanceCreds(c)}
            onExecuteTrade={(tr) => void handleExecuteTrade(tr)}
            onOpenSecurityTab={() => setActiveTab('security')}
          />
        )}

        {activeTab === 'scripts' && (
          <ScriptEditorView
            language={prefs.language}
            symbol={activeSymbol}
            candles={candles}
            scripts={scripts}
            activeScriptResult={scriptResult}
            e2eeUnlocked={Boolean(vaultPassphrase)}
            onApplyScriptResult={(res) => {
              setScriptResult(res);
              if (res && !res.error) setActiveTab('charts');
            }}
            onSaveScript={(sc) => void handleSaveScript(sc)}
            onDeleteScript={(id) => void handleDeleteScript(id)}
          />
        )}

        {activeTab === 'alerts' && (
          <AlertsNewsView
            language={prefs.language}
            activeSymbol={activeSymbol}
            activePrice={activeAsset.price}
            alerts={alerts}
            onCreateAlert={(al) => void handleCreateAlert(al)}
            onToggleAlert={(id) => void handleToggleAlert(id)}
            onDeleteAlert={(id) => void handleDeleteAlert(id)}
            onTriggerNotification={showNotification}
          />
        )}

        {activeTab === 'reports' && (
          <AchievementsReportsView
            language={prefs.language}
            userName={user?.displayName || user?.email || 'Misafir Trader'}
            badges={badges}
            trades={trades}
            balances={paperBalances}
            alerts={alerts}
          />
        )}

        {activeTab === 'security' && (
          <SecurityMobileView
            language={prefs.language}
            userEmail={user?.email || 'trader@vetratrade'}
            preferences={prefs}
            onUpdatePreferences={(p) => void handleUpdatePreferences(p)}
            e2eeUnlocked={Boolean(vaultPassphrase)}
            hasVaultBlob={Boolean(vaultBlob?.ciphertext)}
            onSetupOrUnlockVault={handleSetupOrUnlockVault}
            onLockVault={() => {
              setVaultPassphrase(null);
              setVaultSecrets({});
            }}
            totpEnabled={Boolean(vaultSecrets.totpSecret || vaultBlob?.totpEnabled)}
            onEnableTotp={handleEnableTotp}
            onDisableTotp={handleDisableTotp}
          />
        )}
      </main>

      {/* AI Assistant Drawer */}
      <AIChatPanel
        isOpen={aiOpen}
        onClose={() => setAiOpen(false)}
        language={prefs.language}
        activeSymbol={activeSymbol}
        activePrice={activeAsset.price}
        rsiValue={currentRsi}
        sma20Value={currentSma20}
        netPnl={netPnl}
        winRate={winRate}
        onCreateExtractedAlert={(al) =>
          void handleCreateAlert({
            ...al,
            isActive: true,
            notifyPush: true,
          })
        }
      />

      {/* 2FA TOTP Verification Modal */}
      {totpChallengeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={verify2faChallenge}
            className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold">2FA Güvenlik Doğrulaması</h3>
            <p className="text-xs text-slate-500">
              İşleme devam etmek için Authenticator uygulamanızdaki 6 haneli kodu veya kurtarma kodunu girin.
            </p>
            <input
              type="text"
              value={totpInput}
              onChange={(e) => setTotpInput(e.target.value)}
              placeholder="000000"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-center font-mono text-base tracking-widest"
            />
            {totpError && <div className="text-xs text-rose-500">{totpError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setTotpChallengeOpen(false);
                  setPending2faAction(null);
                }}
                className="flex-1 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                İptal
              </button>
              <button type="submit" className="flex-1 py-2 rounded-lg bg-sky-600 text-white text-xs font-medium">
                Doğrula
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Real Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-sky-500/40 bg-white dark:bg-slate-900 p-3.5 shadow-xl">
          <div className="text-xs font-semibold text-sky-500">{toast.title}</div>
          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{toast.body}</div>
        </div>
      )}
    </div>
  );
}

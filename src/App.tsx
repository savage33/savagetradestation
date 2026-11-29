import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  ArrowLeftRight,
  BatteryCharging,
  Bell,
  Bot,
  Circle,
  Cloud,
  CloudOff,
  Code2,
  Crosshair,
  Globe,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Minus,
  Moon,
  MousePointer,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  TrendingUp,
  Triangle,
  Type as TypeIcon,
  X,
} from 'lucide-react';
import {
  auth,
  deleteUserSubdoc,
  ensureUserProfile,
  signInWithGoogle,
  signOutUser,
  subscribeUserProfile,
  subscribeUserSubcollection,
  updateUserProfileFields,
  upsertUserSubdoc,
} from './lib/firebase';
import { decryptE2EE, encryptE2EE, verifyTotpCode, type EncryptedBlob } from './lib/crypto';
import {
  calcRSI,
  calcSMA,
  DEFAULT_SCRIPT_TEMPLATES,
  executeCustomScript,
  type ScriptRunResult,
} from './lib/indicators';
import { executePythonScript, PYTHON_SCRIPT_TEMPLATES } from './lib/pythonEngine';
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
  DrawingTool,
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
import { ChartOrderBox } from './components/ChartOrderBox';
import { AIChatPanel } from './components/AIChatPanel';
import { ScriptEditorView } from './components/ScriptEditorView';
import { PortfolioBinanceView } from './components/PortfolioBinanceView';
import { AlertsNewsView } from './components/AlertsNewsView';
import { AchievementsReportsView } from './components/AchievementsReportsView';
import { SecurityMobileView } from './components/SecurityMobileView';
import { PWAInstallButton } from './components/PWAInstallButton';

type ActiveTab = 'charts' | 'portfolio' | 'scripts' | 'alerts' | 'reports' | 'security';
type RightDrawer = 'none' | 'indicators' | 'order';

const INITIAL_ASSETS: MarketAsset[] = [
  { symbol: 'BTCUSDT', label: 'BTC / USDT', marketType: 'crypto', price: 96420, changePercent: 2.14, high24h: 97100, low24h: 94150, volume: 28450, precision: 2 },
  { symbol: 'BTCUSDT.P', label: 'BTC / USDT.P', marketType: 'futures', price: 96450, changePercent: 2.18, high24h: 97150, low24h: 94100, volume: 98450, precision: 2 },
  { symbol: 'ETHUSDT', label: 'ETH / USDT', marketType: 'crypto', price: 3420.5, changePercent: 1.62, high24h: 3480, low24h: 3340, volume: 192400, precision: 2 },
  { symbol: 'ETHUSDT.P', label: 'ETH / USDT.P', marketType: 'futures', price: 3422.1, changePercent: 1.65, high24h: 3485, low24h: 3338, volume: 512000, precision: 2 },
  { symbol: 'SOLUSDT', label: 'SOL / USDT', marketType: 'crypto', price: 238.4, changePercent: -0.84, high24h: 244.2, low24h: 232.1, volume: 4100200, precision: 2 },
  { symbol: 'BNBUSDT', label: 'BNB / USDT', marketType: 'crypto', price: 654.2, changePercent: 0.91, high24h: 662, low24h: 645, volume: 320100, precision: 2 },
  { symbol: 'XRPUSDT', label: 'XRP / USDT', marketType: 'crypto', price: 1.482, changePercent: 4.35, high24h: 1.52, low24h: 1.41, volume: 98500000, precision: 4 },
  { symbol: 'EURUSD', label: 'EUR / USD', marketType: 'forex', price: 1.0562, changePercent: 0.18, high24h: 1.0588, low24h: 1.0531, volume: 145000, precision: 5 },
  { symbol: 'GBPUSD', label: 'GBP / USD', marketType: 'forex', price: 1.2684, changePercent: -0.12, high24h: 1.2712, low24h: 1.2645, volume: 112000, precision: 5 },
  { symbol: 'USDJPY', label: 'USD / JPY', marketType: 'forex', price: 151.42, changePercent: 0.41, high24h: 151.95, low24h: 150.8, volume: 98000, precision: 3 },
  { symbol: 'USDTRY', label: 'USD / TRY', marketType: 'forex', price: 34.652, changePercent: 0.22, high24h: 34.71, low24h: 34.55, volume: 82000, precision: 4 },
  { symbol: 'XAUUSD', label: 'XAU / USD', marketType: 'forex', price: 2648.5, changePercent: 0.65, high24h: 2658.0, low24h: 2629.0, volume: 64000, precision: 2 },
];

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

function inferPrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 4;
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  if (price >= 0.01) return 4;
  return 6;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
const INDICATOR_META: Array<{ id: IndicatorId; name: string; desc: string }> = [
  { id: 'SMA20', name: 'SMA (20)', desc: '20 periyot basit hareketli ortalama' },
  { id: 'SMA50', name: 'SMA (50)', desc: '50 periyot orta vade trend ortalaması' },
  { id: 'EMA12', name: 'EMA (12)', desc: '12 periyot hızlı üssel ortalama' },
  { id: 'EMA26', name: 'EMA (26)', desc: '26 periyot üssel ortalama' },
  { id: 'BB', name: 'Bollinger Bantları (20, 2)', desc: 'Volatilite kanal bantları' },
  { id: 'VWAP', name: 'VWAP', desc: 'Hacim ağırlıklı ortalama fiyat' },
  { id: 'RSI', name: 'RSI (14)', desc: 'Göreceli güç endeksi alt paneli' },
  { id: 'MACD', name: 'MACD (12, 26, 9)', desc: 'Momentum ve sinyal histogramı' },
  { id: 'ATR', name: 'ATR (14)', desc: 'Ortalama gerçek aralık volatilitesi' },
];

const FOREX_CODES = new Set(['EUR', 'USD', 'GBP', 'JPY', 'TRY', 'CHF', 'AUD', 'CAD', 'NZD', 'XAU', 'XAG']);

const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: 'dark',
  language: 'tr',
  batterySaver: false,
  compactLayout: false,
  upColor: '#10B981',
  downColor: '#EF4444',
  showGrid: true,
  notifyBrowser: true,
  notifySound: true,
};

function scopeKey(base: string, uid?: string | null): string {
  return `${base}_${uid || 'guest'}`;
}

const DRAWING_TYPE_LABELS: Record<ChartDrawing['type'], string> = {
  rectangle: 'Dikdörtgen',
  trend_line: 'Trend Çizgisi',
  triangle: 'Üçgen',
  circle: 'Daire',
  pen: 'Kalem',
  horizontal_line: 'Yatay Çizgi',
  text: 'Metin',
};

function formatDrawingOptionLabel(d: ChartDrawing, index: number, precision: number): string {
  const typeLabel = DRAWING_TYPE_LABELS[d.type] || 'Şekil';
  if (d.type === 'text') {
    const snippet = (d.label || 'Not').slice(0, 14);
    const p = d.points[0]?.price;
    return `#${index + 1} ${typeLabel}: "${snippet}"${p !== undefined ? ` (${p.toFixed(precision)})` : ''}`;
  }
  if (d.type === 'horizontal_line') {
    const p = d.points[0]?.price ?? d.price;
    return `#${index + 1} ${typeLabel}${p !== undefined ? ` (${p.toFixed(precision)})` : ''}`;
  }
  if (d.points.length >= 2) {
    const firstP = d.points[0].price;
    const lastP = d.points[d.points.length - 1].price;
    return `#${index + 1} ${typeLabel} (${firstP.toFixed(precision)} – ${lastP.toFixed(precision)})`;
  }
  return `#${index + 1} ${typeLabel}`;
}

function buildAssetFromSymbol(rawSym: string, isCustom = true, marketHint?: MarketType): MarketAsset {
  const upper = rawSym.trim().toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const explicitlyFutures = upper.endsWith('.P') || marketHint === 'futures';
  const baseClean = upper.replace(/\.P$/, '');
  const isSixForex = !explicitlyFutures && baseClean.length === 6 && FOREX_CODES.has(baseClean.slice(0, 3)) && FOREX_CODES.has(baseClean.slice(3, 6));
  const marketType: MarketType = isSixForex ? 'forex' : explicitlyFutures ? 'futures' : 'crypto';

  let symbol = baseClean;
  if (marketType !== 'forex') {
    const pair = !baseClean.endsWith('USDT') && !baseClean.endsWith('BTC') ? `${baseClean}USDT` : baseClean;
    symbol = marketType === 'futures' ? `${pair}.P` : pair;
  }

  const label =
    marketType === 'forex'
      ? `${symbol.slice(0, 3)} / ${symbol.slice(3, 6)}`
      : marketType === 'futures'
      ? `${symbol.replace('USDT.P', '')} / USDT.P`
      : `${symbol.replace('USDT', '')} / USDT`;

  const precision = marketType === 'forex' ? (symbol.includes('JPY') ? 3 : symbol.startsWith('XAU') ? 2 : 5) : 4;

  return {
    symbol,
    label,
    marketType,
    price: 1.0,
    changePercent: 0,
    high24h: 0,
    low24h: 0,
    volume: 0,
    precision,
    isCustom,
  };
}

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

  // Navigation & Workspace Panels
  const [activeTab, setActiveTab] = useState<ActiveTab>('charts');
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightDrawer, setRightDrawer] = useState<RightDrawer>('order');
  const [aiOpen, setAiOpen] = useState(false);

  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);

  // Market & Watchlist State
  const [assets, setAssets] = useState<MarketAsset[]>(INITIAL_ASSETS);
  const [newSymbolInput, setNewSymbolInput] = useState('');
  const [symbolDropdownOpen, setSymbolDropdownOpen] = useState(false);
  const [symbolSuggestionTab, setSymbolSuggestionTab] = useState<'all' | 'crypto' | 'futures'>('all');
  const [topBinanceSymbols, setTopBinanceSymbols] = useState<{ spot: TopSymbolEntry[]; futures: TopSymbolEntry[] }>({
    spot: [],
    futures: [],
  });
  const [topSymbolsLoading, setTopSymbolsLoading] = useState(false);
  const symbolBoxRef = useRef<HTMLDivElement | null>(null);
  const [marketFilter, setMarketFilter] = useState<'all' | MarketType>('all');
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [chartType, setChartType] = useState<ChartType>('candlestick');
  const [indicators, setIndicators] = useState<IndicatorId[]>(['SMA20', 'RSI']);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [feedSource, setFeedSource] = useState<'live' | 'cached'>('live');

  // TradingView-style Geometric Drawing & Order Levels State
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawingColor, setDrawingColor] = useState<string>('#38BDF8');
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [focusShapeRequest, setFocusShapeRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [orderLevels, setOrderLevels] = useState<{ sl?: number; tp?: number }>({});
  const [notes, setNotes] = useState('');
  const [workspaces, setWorkspaces] = useState<WorkspaceState[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('ws_primary');

  // Scripts, Alerts, Trades, Vault, Badges
  const [scripts, setScripts] = useState<CustomScript[]>([]);
  const [decryptedCodeMap, setDecryptedCodeMap] = useState<Record<string, string>>({});
  const [activeScriptIds, setActiveScriptIds] = useState<string[]>([]);
  const [activeScriptId, setActiveScriptId] = useState<string>('');
  const [adhocScript, setAdhocScript] = useState<{ title: string; language: 'python' | 'javascript'; code: string } | null>(null);
  const [scriptResult, setScriptResult] = useState<ScriptRunResult | null>(null);
  const [scriptResults, setScriptResults] = useState<ScriptRunResult[]>([]);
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
  const totpApprovalResolver = useRef<((approval: { totpSecret: string; totpCode: string } | null) => void) | null>(null);

  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.symbol === activeSymbol) || assets[0],
    [assets, activeSymbol]
  );

  // Decrypt E2EE user scripts whenever vault is unlocked
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!vaultPassphrase) {
        setDecryptedCodeMap({});
        return;
      }
      const nextMap: Record<string, string> = {};
      for (const sc of scripts) {
        if (sc.code.startsWith('E2EE:')) {
          try {
            const plain = await decryptE2EE(JSON.parse(sc.code.slice(5)), vaultPassphrase);
            nextMap[sc.id] = plain;
          } catch {
            // Skip if passphrase does not match this record
          }
        }
      }
      if (!cancelled) setDecryptedCodeMap(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [scripts, vaultPassphrase]);

  const resolvedScripts = useMemo<CustomScript[]>(
    () =>
      scripts.map((sc) =>
        decryptedCodeMap[sc.id] !== undefined ? { ...sc, code: decryptedCodeMap[sc.id] } : sc
      ),
    [scripts, decryptedCodeMap]
  );

  const toggleScriptOnChart = useCallback((id: string) => {
    setActiveScriptIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const addScriptToChart = useCallback((id: string) => {
    setActiveScriptIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const removeScriptFromChart = useCallback((id: string) => {
    setActiveScriptIds((prev) => prev.filter((x) => x !== id));
  }, []);

  const getScriptTitle = useCallback(
    (id: string): string => {
      if (id === '__adhoc__' && adhocScript) return `${adhocScript.title} (Editör)`;
      const u = resolvedScripts.find((s) => s.id === id);
      if (u) return u.title;
      const py = PYTHON_SCRIPT_TEMPLATES.find((p) => p.id === id);
      if (py) return py.title.replace(/^Python:\s*/, '');
      const js = DEFAULT_SCRIPT_TEMPLATES.find((j) => j.id === id);
      if (js) return js.title;
      return id;
    },
    [adhocScript, resolvedScripts]
  );

  // Auto-run active chart scripts whenever symbol/timeframe candles, scripts, or activeScriptIds change
  useEffect(() => {
    if (activeScriptIds.length === 0 && !adhocScript) {
      setScriptResults([]);
      setScriptResult(null);
      return;
    }

    if (candles.length < 15) return;

    const results: ScriptRunResult[] = [];

    for (const scriptId of activeScriptIds) {
      let chosen: { title: string; language: 'python' | 'javascript'; code: string } | undefined;

      if (scriptId === '__adhoc__' && adhocScript) {
        chosen = adhocScript;
      } else {
        const userMatch = resolvedScripts.find((s) => s.id === scriptId);
        if (userMatch) {
          chosen = {
            title: userMatch.title,
            language: userMatch.language === 'javascript' ? 'javascript' : 'python',
            code: userMatch.code,
          };
        } else {
          const pyTpl = PYTHON_SCRIPT_TEMPLATES.find((t) => t.id === scriptId);
          if (pyTpl) {
            chosen = { title: pyTpl.title, language: 'python', code: pyTpl.code };
          } else {
            const jsTpl = DEFAULT_SCRIPT_TEMPLATES.find((t) => t.id === scriptId);
            if (jsTpl) {
              chosen = { title: jsTpl.title, language: 'javascript', code: jsTpl.code };
            }
          }
        }
      }

      if (!chosen) continue;

      if (chosen.code.startsWith('E2EE:')) {
        results.push({
          plots: [],
          signals: [],
          logs: [],
          winRate: 0,
          totalReturnPct: 0,
          tradeCount: 0,
          error: 'Şifreli scripti grafikte çalıştırmak için Güvenlik sekmesinden E2EE kasasını açın.',
        });
        continue;
      }

      const res =
        chosen.language === 'javascript'
          ? executeCustomScript(chosen.code, candles)
          : executePythonScript(chosen.code, candles);
      results.push(res);
    }

    setScriptResults(results);
    setScriptResult(results[0] || null);
  }, [activeScriptIds, adhocScript, resolvedScripts, candles]);

  // Apply Dark Mode & Battery Saver classes to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');

    if (prefs.batterySaver) root.classList.add('battery-saver');
    else root.classList.remove('battery-saver');
  }, [prefs.theme, prefs.batterySaver]);

  // Load locally cached workspace on mount for instant offline readiness
  useEffect(() => {
    void (async () => {
      const savedPrefs = (await cacheGet<UserPreferences>(scopeKey('user_prefs', null))) || (await cacheGet<UserPreferences>('user_prefs'));
      if (savedPrefs?.value) setPrefs((p) => ({ ...p, ...savedPrefs.value }));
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
          // Ignore mobile browser restrictions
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

  // Firebase Auth listener & Per-User Firestore Subscriptions
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      // Clear previous user's cloud state and load guest-scoped offline cache cleanly
      setWorkspaces([]);
      setBadges([]);
      setVaultBlob(null);
      setVaultPassphrase(null);
      setVaultSecrets({});
      setActiveScriptId('');
      setAdhocScript(null);
      setScriptResult(null);

      void (async () => {
        const savedPrefs = await cacheGet<UserPreferences>(scopeKey('user_prefs', null));
        setPrefs(savedPrefs?.value ? { ...DEFAULT_USER_PREFERENCES, ...savedPrefs.value } : DEFAULT_USER_PREFERENCES);
        const savedCustomSyms = await cacheGet<string[]>(scopeKey('custom_symbols', null));
        if (savedCustomSyms?.value && savedCustomSyms.value.length > 0) {
          setAssets(() => [
            ...INITIAL_ASSETS,
            ...savedCustomSyms.value
              .filter((s) => !INITIAL_ASSETS.some((a) => a.symbol === s))
              .map((s) => buildAssetFromSymbol(s, true)),
          ]);
        } else {
          setAssets(INITIAL_ASSETS);
        }
        const savedScripts = await cacheGet<CustomScript[]>(scopeKey('local_scripts', null));
        setScripts(savedScripts?.value || []);
        const savedAlerts = await cacheGet<PriceAlert[]>(scopeKey('local_alerts', null));
        setAlerts(savedAlerts?.value || []);
        const savedTrades = await cacheGet<TradeRecord[]>(scopeKey('local_trades', null));
        setTrades(savedTrades?.value || []);
      })();
      return;
    }

    // Signed-in user: hydrate per-UID offline cache immediately, ensure profile doc, and subscribe to cloud state
    void ensureUserProfile(user);
    void (async () => {
      const cachedUserPrefs = await cacheGet<UserPreferences>(scopeKey('user_prefs', user.uid));
      if (cachedUserPrefs?.value) {
        setPrefs((p) => ({ ...p, ...cachedUserPrefs.value }));
      }
      const cachedUserScripts = await cacheGet<CustomScript[]>(scopeKey('local_scripts', user.uid));
      if (cachedUserScripts?.value) setScripts(cachedUserScripts.value);
      const cachedUserAlerts = await cacheGet<PriceAlert[]>(scopeKey('local_alerts', user.uid));
      if (cachedUserAlerts?.value) setAlerts(cachedUserAlerts.value);
      const cachedUserTrades = await cacheGet<TradeRecord[]>(scopeKey('local_trades', user.uid));
      if (cachedUserTrades?.value) setTrades(cachedUserTrades.value);
    })();

    const unsubProfile = subscribeUserProfile(user.uid, (data) => {
      if (!data) return;
      const customSyms = Array.isArray(data.customSymbols) ? (data.customSymbols as string[]) : [];
      setAssets(() => [
        ...INITIAL_ASSETS,
        ...customSyms
          .filter((s) => typeof s === 'string' && !INITIAL_ASSETS.some((a) => a.symbol === s))
          .map((s) => buildAssetFromSymbol(s, true)),
      ]);
      void cacheSet(scopeKey('custom_symbols', user.uid), customSyms);

      const restoredPrefs: UserPreferences = {
        theme: data.theme === 'light' || data.theme === 'dark' ? data.theme : DEFAULT_USER_PREFERENCES.theme,
        language:
          data.language === 'tr' || data.language === 'en' || data.language === 'de' || data.language === 'es'
            ? (data.language as AppLanguage)
            : DEFAULT_USER_PREFERENCES.language,
        batterySaver: typeof data.batterySaver === 'boolean' ? data.batterySaver : DEFAULT_USER_PREFERENCES.batterySaver,
        compactLayout: typeof data.compactLayout === 'boolean' ? data.compactLayout : DEFAULT_USER_PREFERENCES.compactLayout,
        upColor: typeof data.upColor === 'string' && data.upColor ? data.upColor : DEFAULT_USER_PREFERENCES.upColor,
        downColor: typeof data.downColor === 'string' && data.downColor ? data.downColor : DEFAULT_USER_PREFERENCES.downColor,
        showGrid: typeof data.showGrid === 'boolean' ? data.showGrid : DEFAULT_USER_PREFERENCES.showGrid,
        notifyBrowser: typeof data.notifyBrowser === 'boolean' ? data.notifyBrowser : DEFAULT_USER_PREFERENCES.notifyBrowser,
        notifySound: typeof data.notifySound === 'boolean' ? data.notifySound : DEFAULT_USER_PREFERENCES.notifySound,
      };
      setPrefs(restoredPrefs);
      void cacheSet(scopeKey('user_prefs', user.uid), restoredPrefs);
    });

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
      const mapped: CustomScript[] = rows.map((r) => ({
        id: r.id,
        title: String(r.title || 'Script'),
        language: r.language === 'javascript' ? 'javascript' : 'python',
        code: String(r.code || ''),
        isEncrypted: Boolean(r.isEncrypted),
        isActive: Boolean(r.isActive),
        updatedAt: Date.now(),
      }));
      setScripts(mapped);
      void cacheSet(scopeKey('local_scripts', user.uid), mapped);
    });

    const unsubAlerts = subscribeUserSubcollection(user.uid, 'alerts', (rows) => {
      const mapped: PriceAlert[] = rows.map((r) => ({
        id: r.id,
        symbol: String(r.symbol || 'BTCUSDT'),
        alertType: (r.alertType as AlertType) || 'price_above',
        targetValue: typeof r.targetValue === 'number' ? r.targetValue : undefined,
        keyword: typeof r.keyword === 'string' ? r.keyword : undefined,
        isActive: Boolean(r.isActive),
        notifyPush: Boolean(r.notifyPush),
        triggeredCount: Number(r.triggeredCount || 0),
        createdAt: Date.now(),
      }));
      setAlerts(mapped);
      void cacheSet(scopeKey('local_alerts', user.uid), mapped);
    });

    const unsubTrades = subscribeUserSubcollection(user.uid, 'trades', (rows) => {
      const mapped: TradeRecord[] = rows.map((r) => ({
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
      }));
      setTrades(mapped);
      void cacheSet(scopeKey('local_trades', user.uid), mapped);
    });

    const unsubVault = subscribeUserSubcollection(user.uid, 'vault', (rows) => {
      if (rows[0]) {
        setVaultBlob({
          salt: String(rows[0].salt || ''),
          iv: String(rows[0].iv || ''),
          ciphertext: String(rows[0].ciphertext || ''),
          totpEnabled: Boolean(rows[0].totpEnabled),
        });
      } else {
        setVaultBlob(null);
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
      unsubProfile();
      unsubWs();
      unsubScripts();
      unsubAlerts();
      unsubTrades();
      unsubVault();
      unsubBadges();
    };
  }, [authReady, user]);

  // Load Top 100 Binance Spot + Top 100 Futures Symbols without requiring any account
  const fetchTopBinanceSymbols = useCallback(async () => {
    if (!isOnline) return;
    setTopSymbolsLoading(true);
    try {
      let loaded = false;
      // 1. Try local server proxy
      try {
        const res = await fetch('/api/binance/top-symbols');
        if (res.ok) {
          const data = (await res.json()) as { spot?: TopSymbolEntry[]; futures?: TopSymbolEntry[] };
          if (Array.isArray(data.spot) && data.spot.length > 0) {
            setTopBinanceSymbols({
              spot: data.spot,
              futures: Array.isArray(data.futures) ? data.futures : [],
            });
            loaded = true;
          }
        }
      } catch {
        // Fall back to direct Binance REST
      }

      // 2. Direct Binance REST fallback (works 100% on Vercel without serverless dependencies)
      if (!loaded) {
        type RawTicker = {
          symbol: string;
          lastPrice: string;
          priceChangePercent: string;
          quoteVolume: string;
          volume: string;
          highPrice: string;
          lowPrice: string;
        };

        const [spotRes, futRes] = await Promise.all([
          fetch('https://api.binance.com/api/v3/ticker/24hr').catch(() => null),
          fetch('https://fapi.binance.com/fapi/v1/ticker/24hr').catch(() => null),
        ]);

        let spotList: TopSymbolEntry[] = [];
        let futList: TopSymbolEntry[] = [];

        if (spotRes && spotRes.ok) {
          const rows = (await spotRes.json()) as RawTicker[];
          spotList = rows
            .filter(
              (r) =>
                r.symbol.endsWith('USDT') &&
                !r.symbol.includes('UPUSDT') &&
                !r.symbol.includes('DOWNUSDT') &&
                !r.symbol.includes('BULL') &&
                !r.symbol.includes('BEAR') &&
                Number(r.lastPrice) > 0
            )
            .sort((a, b) => Number(b.quoteVolume || 0) - Number(a.quoteVolume || 0))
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
        }

        if (futRes && futRes.ok) {
          const rows = (await futRes.json()) as RawTicker[];
          futList = rows
            .filter((r) => r.symbol.endsWith('USDT') && Number(r.lastPrice) > 0)
            .sort((a, b) => Number(b.quoteVolume || 0) - Number(a.quoteVolume || 0))
            .slice(0, 100)
            .map((r) => {
              const price = Number(r.lastPrice);
              return {
                symbol: `${r.symbol}.P`,
                rawSymbol: r.symbol,
                label: `${r.symbol.replace(/USDT$/, '')} Perpetual`,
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
        }

        if (spotList.length > 0 || futList.length > 0) {
          setTopBinanceSymbols({ spot: spotList, futures: futList });
        }
      }
    } catch {
      // ignore offline
    } finally {
      setTopSymbolsLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void fetchTopBinanceSymbols();
  }, [fetchTopBinanceSymbols]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (symbolBoxRef.current && !symbolBoxRef.current.contains(e.target as Node)) {
        setSymbolDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Fetch Public Klines + Cache Offline + Real-time Zero-Auth Binance WebSocket
  useEffect(() => {
    let cancelled = false;
    const cacheKey = `candles_${activeSymbol}_${timeframe}`;
    const isSpotCrypto = activeAsset.marketType === 'crypto';
    const isFuturesCrypto = activeAsset.marketType === 'futures';
    const isBinance = isSpotCrypto || isFuturesCrypto;
    const streamSymbol = activeSymbol.replace(/\.P$/, '').toLowerCase();

    const loadCandles = async () => {
      if (isOnline) {
        let loadedCandles: Candle[] | null = null;

        // 1. Direct Binance Public REST API (Instant, CORS-enabled, 100% works on Vercel without serverless delays)
        if (isBinance) {
          const cleanSym = activeSymbol.replace(/\.P$/, '').toUpperCase();
          const endpoints = isFuturesCrypto
            ? [`https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(cleanSym)}&interval=${encodeURIComponent(timeframe)}&limit=240`]
            : [
                `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(cleanSym)}&interval=${encodeURIComponent(timeframe)}&limit=240`,
                `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(cleanSym)}&interval=${encodeURIComponent(timeframe)}&limit=240`,
              ];

          for (const url of endpoints) {
            try {
              const res = await fetch(url);
              if (res.ok) {
                const raw = (await res.json()) as Array<[number, string, string, string, string, string]>;
                if (Array.isArray(raw) && raw.length > 0) {
                  loadedCandles = raw.map((row) => ({
                    time: Math.floor(row[0] / 1000),
                    open: Number(row[1]),
                    high: Number(row[2]),
                    low: Number(row[3]),
                    close: Number(row[4]),
                    volume: Number(row[5]),
                  }));
                  break;
                }
              }
            } catch {
              // try next mirror or fallback
            }
          }
        }

        // 2. Server proxy fallback (/api/binance/klines or /api/forex/klines)
        if (!loadedCandles || loadedCandles.length === 0) {
          try {
            const endpoint = isBinance
              ? `/api/binance/klines?symbol=${encodeURIComponent(activeSymbol)}&marketType=${isFuturesCrypto ? 'futures' : 'spot'}&interval=${timeframe}&limit=240`
              : `/api/forex/klines?symbol=${encodeURIComponent(activeSymbol)}&interval=${timeframe}&limit=240`;
            const res = await fetch(endpoint);
            if (res.ok) {
              const data = (await res.json()) as { candles?: Candle[] };
              if (data.candles && data.candles.length > 0) {
                loadedCandles = data.candles;
              }
            }
          } catch {
            // fallback
          }
        }

        // 3. For Forex: Fallback to open exchange rate API if server endpoint unavailable
        if (!loadedCandles || loadedCandles.length === 0) {
          if (!isBinance) {
            try {
              const fxRes = await fetch('https://open.er-api.com/v6/latest/USD');
              if (fxRes.ok) {
                const fxData = (await fxRes.json()) as { rates?: Record<string, number> };
                const rates = fxData.rates;
                if (rates) {
                  let spot = activeAsset.price;
                  if (activeSymbol === 'EURUSD' && rates.EUR) spot = 1 / rates.EUR;
                  else if (activeSymbol === 'GBPUSD' && rates.GBP) spot = 1 / rates.GBP;
                  else if (activeSymbol === 'USDJPY' && rates.JPY) spot = rates.JPY;
                  else if (activeSymbol === 'USDTRY' && rates.TRY) spot = rates.TRY;
                  else if (activeSymbol === 'EURTRY' && rates.TRY && rates.EUR) spot = rates.TRY / rates.EUR;
                  loadedCandles = generateFallbackCandles(spot, activeAsset.precision, timeframe);
                }
              }
            } catch {
              // fallback
            }
          }
        }

        if (loadedCandles && loadedCandles.length > 0 && !cancelled) {
          setCandles(loadedCandles);
          setFeedSource('live');
          const lastClose = loadedCandles[loadedCandles.length - 1].close;
          setAssets((prev) =>
            prev.map((a) => (a.symbol === activeSymbol ? { ...a, price: lastClose } : a))
          );
          await cacheSet(cacheKey, loadedCandles);
          return;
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

    let ws: WebSocket | null = null;
    let lastPaint = 0;
    const minPaintGap = prefs.batterySaver ? 1200 : 150;

    // Real-time unauthenticated tick-by-tick WebSocket connection directly from Binance
    if (isBinance && isOnline) {
      try {
        const wsOrigin = isFuturesCrypto ? 'wss://fstream.binance.com/ws' : 'wss://stream.binance.com:9443/ws';
        ws = new WebSocket(`${wsOrigin}/${streamSymbol}@kline_${timeframe}`);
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
            // ignore
          }
        };
      } catch {
        // ignore
      }
    }

    return () => {
      cancelled = true;
      if (ws) ws.close();
    };
  }, [activeSymbol, timeframe, activeAsset.marketType, isOnline, prefs.batterySaver]);

  // Periodic Watchlist Ticker Updates (Spot + Futures + Forex) - Zero-auth, 100% Free
  useEffect(() => {
    if (!isOnline) return;
    const refreshTickers = async () => {
      try {
        const spotSyms = assets.filter((a) => a.marketType === 'crypto').map((a) => a.symbol).slice(0, 30);
        const futSyms = assets.filter((a) => a.marketType === 'futures').map((a) => a.symbol).slice(0, 30);

        type TickerRow = { symbol: string; lastPrice: string; priceChangePercent: string; highPrice: string; lowPrice: string; volume: string };
        const tickerMap = new Map<string, TickerRow>();

        // 1. Direct Binance Public REST Tickers (CORS enabled, instant on Vercel)
        if (spotSyms.length > 0) {
          try {
            const cleanList = spotSyms.map((s) => s.replace(/\.P$/, ''));
            const res = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(cleanList))}`);
            if (res.ok) {
              const rows = (await res.json()) as TickerRow[];
              for (const item of rows) tickerMap.set(item.symbol, item);
            }
          } catch {
            // fallback to server proxy
          }
        }

        if (futSyms.length > 0) {
          try {
            const res = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr');
            if (res.ok) {
              const rows = (await res.json()) as TickerRow[];
              const wanted = new Set(futSyms.map((s) => s.replace(/\.P$/, '')));
              for (const item of rows) {
                if (wanted.has(item.symbol)) {
                  tickerMap.set(`${item.symbol}.P`, { ...item, symbol: `${item.symbol}.P` });
                }
              }
            }
          } catch {
            // fallback to server proxy
          }
        }

        // 2. Server proxy fallback for tickers if direct fetch didn't cover them
        if (tickerMap.size < spotSyms.length + futSyms.length) {
          const [spotRes, futRes] = await Promise.all([
            spotSyms.length > 0
              ? fetch(`/api/binance/ticker?marketType=spot&symbols=${encodeURIComponent(spotSyms.join(','))}`).catch(() => null)
              : Promise.resolve(null),
            futSyms.length > 0
              ? fetch(`/api/binance/ticker?marketType=futures&symbols=${encodeURIComponent(futSyms.join(','))}`).catch(() => null)
              : Promise.resolve(null),
          ]);

          if (spotRes && spotRes.ok) {
            const spotData = (await spotRes.json()) as { tickers?: TickerRow[] };
            for (const item of spotData.tickers || []) {
              if (!tickerMap.has(item.symbol)) tickerMap.set(item.symbol, item);
            }
          }
          if (futRes && futRes.ok) {
            const futData = (await futRes.json()) as { tickers?: TickerRow[] };
            for (const item of futData.tickers || []) {
              if (!tickerMap.has(item.symbol)) tickerMap.set(item.symbol, item);
            }
          }
        }

        // 3. Forex exchange rates (try server proxy, fallback to open.er-api.com)
        let fxRates: Record<string, number> | null = null;
        try {
          const fxRes = await fetch('/api/forex/rates');
          if (fxRes.ok) {
            const fxData = (await fxRes.json()) as { rates?: Record<string, number> };
            if (fxData.rates) fxRates = fxData.rates;
          }
        } catch {
          // fallback
        }

        if (!fxRates) {
          try {
            const fxRes = await fetch('https://open.er-api.com/v6/latest/USD');
            if (fxRes.ok) {
              const fxData = (await fxRes.json()) as { rates?: Record<string, number> };
              const r = fxData.rates;
              if (r) {
                fxRates = {
                  EURUSD: r.EUR ? 1 / r.EUR : 1.056,
                  GBPUSD: r.GBP ? 1 / r.GBP : 1.268,
                  USDJPY: r.JPY || 151.4,
                  USDTRY: r.TRY || 34.65,
                  EURTRY: r.TRY && r.EUR ? r.TRY / r.EUR : 36.59,
                  USDCHF: r.CHF || 0.881,
                  XAUUSD: 2648.5,
                };
              }
            }
          } catch {
            // fallback
          }
        }

        if (tickerMap.size > 0 || fxRates) {
          setAssets((prev) =>
            prev.map((a) => {
              const tick = tickerMap.get(a.symbol);
              if (tick) {
                return {
                  ...a,
                  price: Number(tick.lastPrice),
                  changePercent: Number(tick.priceChangePercent),
                  high24h: Number(tick.highPrice),
                  low24h: Number(tick.lowPrice),
                  volume: Number(tick.volume),
                };
              }
              if (fxRates && fxRates[a.symbol]) {
                return { ...a, price: fxRates[a.symbol] };
              }
              return a;
            })
          );
        }
      } catch {
        // stay on cached values
      }
    };

    void refreshTickers();
    const timer = setInterval(refreshTickers, prefs.batterySaver ? 30_000 : 12_000);
    return () => clearInterval(timer);
  }, [isOnline, prefs.batterySaver, assets.length]);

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

  // Add / Remove Custom Watchlist Symbols (Spot, Futures & Forex)
  const addAssetAndSelect = async (candidate: MarketAsset) => {
    setNewSymbolInput('');
    setSymbolDropdownOpen(false);

    if (assets.some((a) => a.symbol === candidate.symbol)) {
      setActiveSymbol(candidate.symbol);
      return;
    }

    const nextAssets = [...assets, candidate];
    setAssets(nextAssets);
    setActiveSymbol(candidate.symbol);

    const customList = nextAssets.filter((a) => a.isCustom).map((a) => a.symbol).slice(0, 25);
    await cacheSet(scopeKey('custom_symbols', user?.uid), customList);
    if (user) {
      await updateUserProfileFields(user.uid, { customSymbols: customList });
    }
    showNotification('Sembol Eklendi', `${candidate.label} (${candidate.marketType.toUpperCase()}) izleme listesine eklendi.`);
  };

  const handleAddWatchlistSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newSymbolInput.trim();
    if (raw.length < 2) return;
    const candidate = buildAssetFromSymbol(raw, true, symbolSuggestionTab === 'futures' ? 'futures' : undefined);
    await addAssetAndSelect(candidate);
  };

  const handleSelectTopSymbol = async (entry: TopSymbolEntry) => {
    const candidate: MarketAsset = {
      symbol: entry.symbol,
      label: entry.label,
      marketType: entry.marketType,
      price: entry.lastPrice,
      changePercent: entry.changePercent,
      high24h: entry.high24h,
      low24h: entry.low24h,
      volume: entry.volume,
      precision: entry.precision,
      isCustom: true,
    };
    await addAssetAndSelect(candidate);
  };

  const handleRemoveCustomSymbol = async (sym: string) => {
    const nextAssets = assets.filter((a) => a.symbol !== sym);
    setAssets(nextAssets);
    if (activeSymbol === sym) setActiveSymbol('BTCUSDT');
    const customList = nextAssets.filter((a) => a.isCustom).map((a) => a.symbol).slice(0, 25);
    await cacheSet(scopeKey('custom_symbols', user?.uid), customList);
    if (user) {
      await updateUserProfileFields(user.uid, { customSymbols: customList });
    }
  };

  const handleUpdatePreferences = async (patch: Partial<UserPreferences>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await cacheSet(scopeKey('user_prefs', user?.uid), next);
    await cacheSet('user_prefs', next);
    if (user) {
      await updateUserProfileFields(user.uid, {
        language: next.language,
        theme: next.theme,
        batterySaver: next.batterySaver,
        compactLayout: next.compactLayout,
        upColor: next.upColor,
        downColor: next.downColor,
        showGrid: next.showGrid,
        notifyBrowser: next.notifyBrowser,
        notifySound: next.notifySound,
      });
    }
  };

  const handleToggleIndicator = (ind: IndicatorId) => {
    setIndicators((prev) =>
      prev.includes(ind) ? prev.filter((x) => x !== ind) : prev.length < 12 ? [...prev, ind] : prev
    );
  };

  const handleAddDrawing = useCallback((drawing: ChartDrawing) => {
    setDrawings((prev) => [...prev, drawing]);
  }, []);

  const handleUpdateDrawing = useCallback((updated: ChartDrawing) => {
    setDrawings((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  }, []);

  const handleDeleteDrawing = useCallback((id: string) => {
    setDrawings((prev) => prev.filter((d) => d.id !== id));
    setSelectedDrawingId((prev) => (prev === id ? null : prev));
  }, []);

  const handleSaveScript = async (sc: CustomScript) => {
    let codeToStore = sc.code;
    if (sc.isEncrypted && vaultPassphrase) {
      const enc = await encryptE2EE(sc.code, vaultPassphrase);
      codeToStore = `E2EE:${JSON.stringify(enc)}`;
    }
    const normalized: CustomScript = { ...sc, language: sc.language || 'python' };
    const updated = [normalized, ...scripts.filter((x) => x.id !== sc.id)];
    setScripts(updated);
    await cacheSet(scopeKey('local_scripts', user?.uid), updated);
    if (user) {
      await upsertUserSubdoc(user.uid, 'scripts', sc.id, {
        title: normalized.title,
        language: normalized.language,
        code: codeToStore.slice(0, 29000),
        isEncrypted: normalized.isEncrypted,
        isActive: normalized.isActive,
      });
    }
    void unlockBadge('custom_script');
  };

  const handleDeleteScript = async (id: string) => {
    const next = scripts.filter((x) => x.id !== id);
    setScripts(next);
    setActiveScriptIds((prev) => prev.filter((x) => x !== id));
    if (activeScriptId === id) {
      setActiveScriptId('');
    }
    await cacheSet(scopeKey('local_scripts', user?.uid), next);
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
    await cacheSet(scopeKey('local_alerts', user?.uid), next);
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
    await cacheSet(scopeKey('local_alerts', user?.uid), next);
    if (user) {
      await upsertUserSubdoc(user.uid, 'alerts', id, { isActive: nextActive });
    }
  };

  const handleDeleteAlert = async (id: string) => {
    const next = alerts.filter((a) => a.id !== id);
    setAlerts(next);
    await cacheSet(scopeKey('local_alerts', user?.uid), next);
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
    await cacheSet(scopeKey('local_trades', user?.uid), next);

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
    showNotification('İşlem Gerçekleşti', `${tr.side} ${tr.quantity} ${tr.symbol} @ ${tr.price}`);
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
        await persistVault(vaultPassphrase, nextSecrets, Boolean(vaultSecrets.totpSecret));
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
    if (!vaultPassphrase) {
      showNotification('Kasayı Açın', 'TOTP etkinleştirmek için önce E2EE kasa parolanızı girin.');
      return;
    }
    const nextSecrets: VaultSecrets = { ...vaultSecrets, totpSecret: secret, backupCodes };
    setVaultSecrets(nextSecrets);
    await persistVault(vaultPassphrase, nextSecrets, true);
    void unlockBadge('mfa_shield');
  };

  const handleDisableTotp = async () => {
    const nextSecrets: VaultSecrets = { ...vaultSecrets, totpSecret: undefined, backupCodes: undefined };
    setVaultSecrets(nextSecrets);
    if (vaultPassphrase) {
      await persistVault(vaultPassphrase, nextSecrets, false);
    }
  };

  const requestTotpApproval = async (): Promise<{ totpSecret: string; totpCode: string } | null> => {
    if (!vaultSecrets.totpSecret) {
      showNotification('TOTP Gerekli', 'Canlı işlem öncesi Güvenlik sekmesinden 2FA etkinleştirin.');
      return null;
    }
    return new Promise((resolve) => {
      totpApprovalResolver.current = resolve;
      setTotpInput('');
      setTotpError('');
      setTotpChallengeOpen(true);
    });
  };

  const verify2faChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultSecrets.totpSecret) return;
    const submittedCode = totpInput.trim();
    const numericOk = await verifyTotpCode(vaultSecrets.totpSecret, submittedCode);
    const backupOk = vaultSecrets.backupCodes?.includes(submittedCode.toUpperCase()) ?? false;
    const ok = numericOk || backupOk;
    if (!ok) {
      setTotpError('Doğrulama kodu geçersiz.');
      return;
    }
    setTotpError('');
    setTotpInput('');
    setTotpChallengeOpen(false);
    if (totpApprovalResolver.current) {
      if (!numericOk) {
        totpApprovalResolver.current(null);
      } else {
        totpApprovalResolver.current({
          totpSecret: vaultSecrets.totpSecret,
          totpCode: submittedCode,
        });
      }
      totpApprovalResolver.current = null;
      setTotpError('');
      return;
    }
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

  const filteredTopSuggestions = useMemo(() => {
    const q = newSymbolInput.trim().toUpperCase();
    const pool =
      symbolSuggestionTab === 'crypto'
        ? topBinanceSymbols.spot
        : symbolSuggestionTab === 'futures'
        ? topBinanceSymbols.futures
        : [...topBinanceSymbols.spot, ...topBinanceSymbols.futures].sort((a, b) => b.quoteVolume - a.quoteVolume);

    if (!q) return pool.slice(0, 100);
    return pool.filter((s) => s.symbol.includes(q) || s.rawSymbol.includes(q) || s.label.includes(q)).slice(0, 100);
  }, [newSymbolInput, symbolSuggestionTab, topBinanceSymbols]);

  const drawingToolsList: Array<{ id: DrawingTool; label: string; icon: React.ReactNode }> = [
    { id: 'cursor', label: 'İmleç / Taşı & Boyutlandır', icon: <MousePointer className="w-4 h-4" /> },
    { id: 'pen', label: 'Serbest Kalem', icon: <Pencil className="w-4 h-4" /> },
    { id: 'horizontal_line', label: 'Yatay Çizgi', icon: <Minus className="w-4 h-4" /> },
    { id: 'trend_line', label: 'Trend Çizgisi', icon: <TrendingUp className="w-4 h-4" /> },
    { id: 'rectangle', label: 'Dikdörtgen (Orta Çizgili)', icon: <Square className="w-4 h-4" /> },
    { id: 'triangle', label: 'Üçgen Formasyon', icon: <Triangle className="w-4 h-4" /> },
    { id: 'circle', label: 'Daire / Elips', icon: <Circle className="w-4 h-4" /> },
    { id: 'text', label: 'Metin Etiketi', icon: <TypeIcon className="w-4 h-4" /> },
  ];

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

        {/* Zone 3: 1 Primary Action */}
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

      {/* Mobile Nav Bar */}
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

      {/* Workspace Utility Bar */}
      <div className="px-4 lg:px-6 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          {activeTab === 'charts' && (
            <button
              onClick={() => setLeftPanelOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              title={leftPanelOpen ? 'Sol Paneli Gizle' : 'Sol Paneli Göster'}
            >
              {leftPanelOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
              <span>{leftPanelOpen ? 'Paneli Gizle' : 'İzleme Listesi'}</span>
            </button>
          )}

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
      <main className="flex-1 p-3 lg:p-4 max-w-[1800px] w-full mx-auto">
        {activeTab === 'charts' && (
          <div className="flex flex-col lg:flex-row gap-3 items-stretch min-h-[640px]">
            {/* Collapsible Left Watchlist Sidebar */}
            {leftPanelOpen && (
              <aside className="w-full lg:w-72 shrink-0 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">{t(prefs.language, 'watchlist')}</h2>
                  <button
                    onClick={() => setLeftPanelOpen(false)}
                    title="Paneli Gizle"
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <PanelLeftClose className="w-4 h-4" />
                  </button>
                </div>

                {/* Add New Symbol Textbox with Top 100 Binance Spot & Futures Autocomplete */}
                <div ref={symbolBoxRef} className="relative">
                  <form onSubmit={handleAddWatchlistSymbol} className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={newSymbolInput}
                        onFocus={() => {
                          setSymbolDropdownOpen(true);
                          if (topBinanceSymbols.spot.length === 0 && !topSymbolsLoading) {
                            void fetchTopBinanceSymbols();
                          }
                        }}
                        onClick={() => setSymbolDropdownOpen(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setSymbolDropdownOpen(false);
                        }}
                        onChange={(e) => {
                          setNewSymbolInput(e.target.value.toUpperCase());
                          setSymbolDropdownOpen(true);
                        }}
                        placeholder="Sembol ara / ekle (BTC, SOL.P...)"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent pl-7 pr-2 py-1.5 text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                    <button
                      type="submit"
                      title="Listeye Ekle"
                      className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium shrink-0 flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Ekle
                    </button>
                  </form>

                  {/* Top 100 Spot + Top 100 Futures Dropdown */}
                  {symbolDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131F] shadow-2xl overflow-hidden">
                      <div className="p-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 text-[11px]">
                        {(
                          [
                            ['all', 'Tümü (Top)'],
                            ['crypto', `Spot (${topBinanceSymbols.spot.length || 100})`],
                            ['futures', `Futures (${topBinanceSymbols.futures.length || 100})`],
                          ] as const
                        ).map(([tabId, label]) => (
                          <button
                            key={tabId}
                            type="button"
                            onClick={() => setSymbolSuggestionTab(tabId)}
                            className={`flex-1 py-1 px-1.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                              symbolSuggestionTab === tabId
                                ? 'bg-sky-600 text-white'
                                : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                        {topSymbolsLoading && filteredTopSuggestions.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500">
                            Binance Top 100 Spot &amp; Futures yükleniyor...
                          </div>
                        ) : filteredTopSuggestions.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500">
                            Eşleşen sembol bulunamadı. Doğrudan Ekle tuşuna basabilirsiniz.
                          </div>
                        ) : (
                          filteredTopSuggestions.map((item) => (
                            <button
                              key={item.symbol}
                              type="button"
                              onClick={() => void handleSelectTopSymbol(item)}
                              className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold font-mono text-slate-900 dark:text-slate-100 truncate">
                                  {item.symbol}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {item.marketType === 'futures' ? 'Binance Futures' : 'Binance Spot'} · Hacim ${(item.quoteVolume / 1_000_000).toFixed(1)}M
                                </div>
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0 ml-2">
                                <div className="text-xs font-medium">{item.lastPrice.toFixed(item.precision)}</div>
                                <div className={`text-[10px] ${item.changePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                  {item.changePercent >= 0 ? '+' : ''}{item.changePercent.toFixed(2)}%
                                </div>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Market Filter Segmented Control */}
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-[11px]">
                  {(['all', 'crypto', 'futures', 'forex'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setMarketFilter(f)}
                      className={`flex-1 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                        marketFilter === f
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500'
                      }`}
                    >
                      {f === 'all' ? 'Tümü' : f === 'crypto' ? 'Spot' : f === 'futures' ? 'Futures' : t(prefs.language, 'forex')}
                    </button>
                  ))}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[300px] overflow-y-auto">
                  {filteredAssets.map((item) => {
                    const selected = item.symbol === activeSymbol;
                    return (
                      <div
                        key={item.symbol}
                        onClick={() => setActiveSymbol(item.symbol)}
                        className={`w-full py-2 px-2 flex items-center justify-between text-left rounded-lg cursor-pointer transition-colors ${
                          selected ? 'bg-sky-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1">
                            <span className="truncate">{item.label}</span>
                            {item.isCustom && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRemoveCustomSymbol(item.symbol);
                                }}
                                title="Listeden Çıkar"
                                className="text-slate-400 hover:text-rose-500 shrink-0"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 uppercase">
                            {item.marketType === 'futures' ? 'Futures Perp' : item.marketType === 'crypto' ? 'Spot Kripto' : 'Forex'}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0 ml-2">
                          <div className="text-xs font-semibold">{item.price.toFixed(item.precision)}</div>
                          <div className={`text-[11px] ${item.changePercent >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {item.changePercent >= 0 ? '+' : ''}{item.changePercent.toFixed(2)}%
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Cloud Workspaces & Encrypted Notes */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 mt-auto">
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
            )}

            {/* Center Chart + Right TradingView Panels + Right Vertical Tool Rail */}
            <section className="flex-1 min-w-0 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] flex flex-col overflow-hidden">
              {/* Clean Chart Header */}
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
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
                      <span>RSI(14): {currentRsi !== undefined ? currentRsi.toFixed(1) : '-'}</span>
                      <span aria-hidden="true">·</span>
                      <span>SMA(20): {currentSma20 !== undefined ? currentSma20.toFixed(activeAsset.precision) : '-'}</span>
                    </div>
                  </div>
                </div>

                {/* Timeframes & Chart Type */}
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

                  {/* Chart Module Script Selector Dropdown (Allows adding multiple scripts!) */}
                  <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2 py-1">
                    <Code2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        addScriptToChart(val);
                      }}
                      title="Grafiğe Script Ekle (Birden fazla script aynı anda eklenebilir)"
                      className="bg-transparent text-xs max-w-[175px] focus:outline-none text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      <option value="" className="dark:bg-slate-900">
                        {activeScriptIds.length > 0 ? `+ Script Ekle (${activeScriptIds.length} Aktif)` : '+ Script Ekle...'}
                      </option>
                      {resolvedScripts.length > 0 && (
                        <optgroup label="Kişisel Scriptlerim" className="dark:bg-slate-900">
                          {resolvedScripts.map((sc) => (
                            <option key={sc.id} value={sc.id} className="dark:bg-slate-900">
                              {activeScriptIds.includes(sc.id) ? '✓ ' : ''}{sc.title} ({sc.language === 'javascript' ? 'JS' : 'Py'})
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {adhocScript && (
                        <option value="__adhoc__" className="dark:bg-slate-900">
                          {activeScriptIds.includes('__adhoc__') ? '✓ ' : ''}{adhocScript.title} (Editör)
                        </option>
                      )}
                      <optgroup label="Python Şablonları" className="dark:bg-slate-900">
                        {PYTHON_SCRIPT_TEMPLATES.map((tpl) => (
                          <option key={tpl.id} value={tpl.id} className="dark:bg-slate-900">
                            {activeScriptIds.includes(tpl.id) ? '✓ ' : ''}{tpl.title}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="JS Şablonları" className="dark:bg-slate-900">
                        {DEFAULT_SCRIPT_TEMPLATES.map((tpl) => (
                          <option key={tpl.id} value={tpl.id} className="dark:bg-slate-900">
                            {activeScriptIds.includes(tpl.id) ? '✓ ' : ''}{tpl.title}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    {activeScriptIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveScriptIds([]);
                          setAdhocScript(null);
                        }}
                        title="Tüm Script Katmanlarını Kaldır"
                        className="text-slate-400 hover:text-rose-500 p-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {/* Chart Shapes Dropdown Box (Lists All Chart Objects & Auto-Focuses on Selection) */}
                  <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2 py-1">
                    <Crosshair className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <select
                      value={selectedDrawingId && drawings.some((d) => d.id === selectedDrawingId) ? selectedDrawingId : ''}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (!id) {
                          setSelectedDrawingId(null);
                          return;
                        }
                        setActiveTool('cursor');
                        setSelectedDrawingId(id);
                        setFocusShapeRequest({ id, nonce: Date.now() });
                      }}
                      title="Grafikteki Şekiller (Seçildiğinde Konuma Odaklanır)"
                      className="bg-transparent text-xs max-w-[195px] focus:outline-none text-slate-800 dark:text-slate-100 font-mono tabular-nums"
                    >
                      <option value="" className="dark:bg-slate-900">
                        Şekiller ({drawings.length})
                      </option>
                      {drawings.map((d, idx) => (
                        <option key={d.id} value={d.id} className="dark:bg-slate-900">
                          {formatDrawingOptionLabel(d, idx, activeAsset.precision)}
                        </option>
                      ))}
                    </select>
                    {selectedDrawingId && drawings.some((d) => d.id === selectedDrawingId) && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTool('cursor');
                            setFocusShapeRequest({ id: selectedDrawingId, nonce: Date.now() });
                          }}
                          title="Seçili Şekle Odaklan"
                          className="text-sky-500 hover:text-sky-400 px-1 text-[11px] font-medium whitespace-nowrap"
                        >
                          Odakla
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDrawing(selectedDrawingId)}
                          title="Seçili Şekli Sil"
                          className="text-slate-400 hover:text-rose-500 p-0.5"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    onClick={() => setActiveTab('alerts')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    <Bell className="w-3.5 h-3.5 text-amber-500" />
                    Alarm
                  </button>
                </div>
              </div>

              {/* Active Multi-Script Chips Bar (Allows individual script removal with one click) */}
              {activeScriptIds.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap px-3 py-1.5 bg-slate-900/60 border-b border-slate-800/80 text-xs shrink-0">
                  <span className="text-slate-400 font-medium flex items-center gap-1 mr-1">
                    <Code2 className="w-3.5 h-3.5 text-sky-400" />
                    Grafikteki Scriptler ({activeScriptIds.length}):
                  </span>
                  {activeScriptIds.map((sid) => (
                    <span
                      key={sid}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[11px] font-medium"
                    >
                      <span className="truncate max-w-[200px]">{getScriptTitle(sid)}</span>
                      <button
                        type="button"
                        onClick={() => removeScriptFromChart(sid)}
                        className="text-slate-400 hover:text-rose-400 p-0.5 rounded transition-colors cursor-pointer"
                        title="Bu scripti grafikten kaldır"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setActiveScriptIds([])}
                    className="text-slate-400 hover:text-rose-400 text-[11px] underline ml-2 cursor-pointer transition-colors"
                  >
                    Tümünü Kaldır
                  </button>
                </div>
              )}

              {/* Chart Canvas + Expandable Right Drawers (Order Ticket / Indicators) + Vertical Tool Rail */}
              <div className="flex-1 flex min-h-[540px]">
                {/* Main Canvas */}
                <div className="flex-1 min-w-0 relative">
                  <TradingChart
                    candles={candles}
                    symbol={activeSymbol}
                    precision={activeAsset.precision}
                    livePrice={activeAsset.price}
                    chartType={chartType}
                    indicators={indicators}
                    drawings={drawings}
                    scriptResult={scriptResult}
                    scriptResults={scriptResults}
                    theme={prefs.theme}
                    upColor={prefs.upColor}
                    downColor={prefs.downColor}
                    showGrid={prefs.showGrid}
                    activeTool={activeTool}
                    drawingColor={drawingColor}
                    orderLevels={orderLevels}
                    selectedDrawingId={selectedDrawingId}
                    focusRequest={focusShapeRequest}
                    onSelectDrawing={setSelectedDrawingId}
                    onAddDrawing={handleAddDrawing}
                    onUpdateDrawing={handleUpdateDrawing}
                    onDeleteDrawing={handleDeleteDrawing}
                    onQuickTradeClick={() => setRightDrawer('order')}
                  />
                </div>

                {/* Docked Right Indicators Drawer (inside Right Bar) */}
                {rightDrawer === 'indicators' && (
                  <div className="w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-3.5 flex flex-col gap-3 overflow-y-auto">
                    <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Teknik Göstergeler ({indicators.length})
                      </span>
                      <button
                        onClick={() => setRightDrawer('none')}
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {INDICATOR_META.map((ind) => {
                        const active = indicators.includes(ind.id);
                        return (
                          <button
                            key={ind.id}
                            onClick={() => handleToggleIndicator(ind.id)}
                            className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                              active
                                ? 'border-sky-500 bg-sky-500/10'
                                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className={`text-xs font-semibold font-mono ${active ? 'text-sky-500' : ''}`}>
                                {ind.name}
                              </span>
                              <span className={`text-[11px] font-medium ${active ? 'text-emerald-500' : 'text-slate-400'}`}>
                                {active ? 'Aktif' : 'Ekle'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">{ind.desc}</div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <button
                        onClick={() => setActiveTab('scripts')}
                        className="w-full py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium"
                      >
                        Python Script Editörünü Aç
                      </button>
                      {activeScriptIds.length > 0 && (
                        <button
                          onClick={() => {
                            setActiveScriptIds([]);
                            setActiveScriptId('');
                            setAdhocScript(null);
                            setScriptResult(null);
                            setScriptResults([]);
                          }}
                          className="w-full py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-medium"
                        >
                          Tüm Script Katmanlarını Kaldır ({activeScriptIds.length})
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Docked Right Order Entry Box (TradingView style) */}
                {rightDrawer === 'order' && (
                  <ChartOrderBox
                    symbol={activeSymbol}
                    price={activeAsset.price}
                    precision={activeAsset.precision}
                    hasBinanceCreds={Boolean(vaultSecrets.binanceApiKey && vaultSecrets.binanceApiSecret)}
                    onExecuteTrade={(tr) => void handleExecuteTrade(tr)}
                    onSetOrderLevels={setOrderLevels}
                    onClose={() => setRightDrawer('none')}
                  />
                )}

                {/* Right-Side TradingView Vertical Tool & Panel Rail */}
                <aside className="w-12 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B0F17] py-2 flex flex-col items-center gap-1.5">
                  {/* Panel toggles inside Right Bar: Order Ticket & Indicators */}
                  <button
                    onClick={() => setRightDrawer((d) => (d === 'order' ? 'none' : 'order'))}
                    title="Alım / Satım İşlem Kutusu"
                    className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                      rightDrawer === 'order'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => setRightDrawer((d) => (d === 'indicators' ? 'none' : 'indicators'))}
                    title="Teknik Göstergeler"
                    className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                      rightDrawer === 'indicators'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Activity className="w-4 h-4" />
                  </button>

                  <div className="w-6 h-px bg-slate-200 dark:bg-slate-800 my-1" />

                  {/* Geometric Shapes & Drawing Tools */}
                  {drawingToolsList.map((tool) => (
                    <button
                      key={tool.id}
                      onClick={() => setActiveTool(tool.id)}
                      title={tool.label}
                      className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                        activeTool === tool.id
                          ? 'bg-sky-500/15 text-sky-500 border border-sky-500/40'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tool.icon}
                    </button>
                  ))}

                  {/* Drawing Color Picker */}
                  <label
                    title="Çizim Rengi"
                    className="w-8 h-8 rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer mt-1"
                  >
                    <span
                      className="w-4 h-4 rounded-sm"
                      style={{ backgroundColor: drawingColor }}
                    />
                    <input
                      type="color"
                      value={drawingColor}
                      onChange={(e) => setDrawingColor(e.target.value)}
                      className="sr-only"
                    />
                  </label>

                  {/* Clear Drawings */}
                  {drawings.length > 0 && (
                    <button
                      onClick={() => setDrawings([])}
                      title="Tüm Çizimleri Temizle"
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 mt-auto"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </aside>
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
            onRequireTotpApproval={requestTotpApproval}
          />
        )}

        {activeTab === 'scripts' && (
          <ScriptEditorView
            language={prefs.language}
            ownerLabel={user?.displayName || user?.email || 'Yerel Misafir'}
            symbol={activeSymbol}
            candles={candles}
            scripts={resolvedScripts}
            activeScriptIds={activeScriptIds}
            activeScriptResult={scriptResult}
            e2eeUnlocked={Boolean(vaultPassphrase)}
            onToggleScriptOnChart={toggleScriptOnChart}
            onApplyScriptResult={(res, meta) => {
              setScriptResult(res);
              if (!res) {
                setActiveScriptId('');
                setActiveScriptIds([]);
                setAdhocScript(null);
                setScriptResults([]);
                return;
              }
              if (meta && !res.error) {
                const exactSaved = resolvedScripts.find((s) => s.id === meta.id && s.code === meta.code);
                const exactPyTpl = PYTHON_SCRIPT_TEMPLATES.find((t) => t.id === meta.id && t.code === meta.code);
                const exactJsTpl = DEFAULT_SCRIPT_TEMPLATES.find((t) => t.id === meta.id && t.code === meta.code);
                if (exactSaved || exactPyTpl || exactJsTpl) {
                  setAdhocScript(null);
                  setActiveScriptId(meta.id);
                  addScriptToChart(meta.id);
                } else {
                  setAdhocScript({ title: meta.title, language: meta.language, code: meta.code });
                  setActiveScriptId('__adhoc__');
                  addScriptToChart('__adhoc__');
                }
                setActiveTab('charts');
              }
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

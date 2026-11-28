export type AppLanguage = 'tr' | 'en' | 'de' | 'es';
export type MarketType = 'crypto' | 'futures' | 'forex';
export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';
export type ChartType = 'candlestick' | 'hollow' | 'line' | 'area';
export type IndicatorId = 'SMA20' | 'SMA50' | 'EMA12' | 'EMA26' | 'BB' | 'VWAP' | 'RSI' | 'MACD' | 'ATR';

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketAsset {
  symbol: string;
  label: string;
  marketType: MarketType;
  price: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  volume: number;
  precision: number;
  isCustom?: boolean;
}

export type DrawingTool =
  | 'cursor'
  | 'pen'
  | 'horizontal_line'
  | 'trend_line'
  | 'rectangle'
  | 'triangle'
  | 'circle'
  | 'text';

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingTool, 'cursor'>;
  points: DrawingPoint[];
  label?: string;
  color: string;
  // Backward-compatible optional fields
  price?: number;
  time?: number;
}

export interface WorkspaceState {
  id: string;
  name: string;
  symbol: string;
  marketType: MarketType;
  timeframe: Timeframe;
  chartType: ChartType;
  indicators: IndicatorId[];
  drawings: ChartDrawing[];
  notes: string;
  updatedAt: number;
}

export interface CustomScript {
  id: string;
  title: string;
  language?: 'python' | 'javascript';
  code: string;
  isEncrypted: boolean;
  isActive: boolean;
  updatedAt: number;
}

export type AlertType = 'price_above' | 'price_below' | 'keyword' | 'rsi_high' | 'rsi_low';

export interface PriceAlert {
  id: string;
  symbol: string;
  alertType: AlertType;
  targetValue?: number;
  keyword?: string;
  isActive: boolean;
  notifyPush: boolean;
  triggeredCount: number;
  createdAt: number;
}

export interface TradeRecord {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  quantity: number;
  price: number;
  total: number;
  pnl: number;
  mode: 'paper' | 'binance_live' | 'binance_testnet';
  note?: string;
  createdAt: number;
}

export interface BinanceBalance {
  asset: string;
  free: string;
  locked: string;
}

export interface VaultSecrets {
  binanceApiKey?: string;
  binanceApiSecret?: string;
  binanceNetwork?: 'live' | 'testnet';
  totpSecret?: string;
  backupCodes?: string[];
}

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  publishedAt: string;
  categories: string;
  impact?: 'high' | 'medium' | 'low';
  sentiment?: 'bullish' | 'bearish' | 'neutral';
  aiNote?: string;
  matchedKeyword?: string;
}

export interface AchievementBadge {
  key: string;
  progress: number;
  unlocked: boolean;
  unlockedAt?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  alertsCreated?: number;
  suggestions?: string[];
}

export interface UserPreferences {
  theme: 'dark' | 'light';
  language: AppLanguage;
  batterySaver: boolean;
  compactLayout: boolean;
  upColor: string;
  downColor: string;
  showGrid: boolean;
  notifyBrowser: boolean;
  notifySound: boolean;
}

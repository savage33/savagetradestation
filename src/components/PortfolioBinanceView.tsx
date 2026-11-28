import React, { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, KeyRound, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import type { AppLanguage, BinanceBalance, TradeRecord } from '../types/trading';
import { t } from '../lib/i18n';

interface PortfolioBinanceViewProps {
  language: AppLanguage;
  activeSymbol: string;
  activePrice: number;
  trades: TradeRecord[];
  binanceCredentials: { apiKey: string; apiSecret: string; network: 'live' | 'testnet' } | null;
  paperBalances: BinanceBalance[];
  onSaveBinanceCredentials: (creds: { apiKey: string; apiSecret: string; network: 'live' | 'testnet' }) => void;
  onExecuteTrade: (trade: Omit<TradeRecord, 'id' | 'createdAt'>) => void;
  onOpenSecurityTab: () => void;
  onRequireTotpApproval: () => Promise<{ totpSecret: string; totpCode: string } | null>;
}

export const PortfolioBinanceView: React.FC<PortfolioBinanceViewProps> = ({
  language,
  activeSymbol,
  activePrice,
  trades,
  binanceCredentials,
  paperBalances,
  onSaveBinanceCredentials,
  onExecuteTrade,
  onOpenSecurityTab,
  onRequireTotpApproval,
}) => {
  const [mode, setMode] = useState<'paper' | 'binance_testnet' | 'binance_live'>(
    binanceCredentials ? (binanceCredentials.network === 'live' ? 'binance_live' : 'binance_testnet') : 'paper'
  );
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [quantity, setQuantity] = useState('0.05');
  const [limitPrice, setLimitPrice] = useState(String(activePrice));
  const [orderStatus, setOrderStatus] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Binance API credential form (stored encrypted via E2EE vault callback)
  const [apiKeyInput, setApiKeyInput] = useState(binanceCredentials?.apiKey || '');
  const [apiSecretInput, setApiSecretInput] = useState(binanceCredentials?.apiSecret || '');
  const [netInput, setNetInput] = useState<'live' | 'testnet'>(binanceCredentials?.network || 'testnet');
  const [liveBalances, setLiveBalances] = useState<BinanceBalance[]>([]);
  const [binanceTrades, setBinanceTrades] = useState<Array<{ id: number; symbol: string; price: string; qty: string; isBuyer: boolean; time: number }>>([]);
  const [orderBook, setOrderBook] = useState<{ bids: Array<[string, string]>; asks: Array<[string, string]> }>({
    bids: [],
    asks: [],
  });
  const [loadingBinance, setLoadingBinance] = useState(false);

  useEffect(() => {
    setLimitPrice(String(activePrice));
  }, [activePrice]);

  // Fetch Binance public orderbook depth for active crypto symbol
  useEffect(() => {
    const clean = activeSymbol.endsWith('USDT') ? activeSymbol : 'BTCUSDT';
    let cancelled = false;
    const loadDepth = async () => {
      try {
        const res = await fetch(`/api/binance/depth?symbol=${encodeURIComponent(clean)}&limit=10`);
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { bids?: Array<[string, string]>; asks?: Array<[string, string]> };
          setOrderBook({
            bids: (data.bids || []).slice(0, 8),
            asks: (data.asks || []).slice(0, 8).reverse(),
          });
        }
      } catch {
        // Offline / fallback quietly
      }
    };
    void loadDepth();
    const timer = setInterval(loadDepth, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSymbol]);

  const syncBinanceAccount = async (creds = binanceCredentials) => {
    if (!creds?.apiKey || !creds?.apiSecret) return;
    setLoadingBinance(true);
    setOrderStatus('');
    try {
      const res = await fetch('/api/binance/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      const data = (await res.json()) as { balances?: BinanceBalance[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Binance bağlantı hatası');
      setLiveBalances(data.balances || []);

      const cleanSym = activeSymbol.endsWith('USDT') ? activeSymbol : 'BTCUSDT';
      const trRes = await fetch('/api/binance/trades', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...creds, symbol: cleanSym }),
      });
      if (trRes.ok) {
        const trData = (await trRes.json()) as { trades?: Array<{ id: number; symbol: string; price: string; qty: string; isBuyer: boolean; time: number }> };
        setBinanceTrades(trData.trades || []);
      }
      setOrderStatus('Binance hesap bakiyeleri ve işlem geçmişi senkronize edildi.');
    } catch (err) {
      setOrderStatus(err instanceof Error ? err.message : 'Binance API hatası.');
    } finally {
      setLoadingBinance(false);
    }
  };

  useEffect(() => {
    if (!binanceCredentials) return;
    void syncBinanceAccount(binanceCredentials);
    const timer = window.setInterval(() => void syncBinanceAccount(binanceCredentials), 30_000);
    return () => window.clearInterval(timer);
  }, [binanceCredentials?.apiKey, binanceCredentials?.apiSecret, binanceCredentials?.network]);

  const handleConnectBinance = async (e: React.FormEvent) => {
    e.preventDefault();
    const creds = { apiKey: apiKeyInput.trim(), apiSecret: apiSecretInput.trim(), network: netInput };
    onSaveBinanceCredentials(creds);
    setMode(netInput === 'live' ? 'binance_live' : 'binance_testnet');
    await syncBinanceAccount(creds);
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(quantity);
    const px = orderType === 'LIMIT' ? Number(limitPrice) : activePrice;
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(px) || px <= 0) {
      setOrderStatus('Geçerli miktar ve fiyat giriniz.');
      return;
    }

    setSubmitting(true);
    setOrderStatus('');

    try {
      if (mode !== 'paper') {
        if (!binanceCredentials?.apiKey || !binanceCredentials?.apiSecret) {
          throw new Error('Canlı/Testnet işlemi için önce Binance API anahtarınızı bağlayın.');
        }
        let totpApproval: { totpSecret: string; totpCode: string } | undefined;
        if (mode === 'binance_live') {
          const approval = await onRequireTotpApproval();
          if (!approval) throw new Error('Canlı işlem için TOTP doğrulaması iptal edildi.');
          totpApproval = approval;
        }
        const res = await fetch('/api/binance/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...binanceCredentials,
            ...(totpApproval ?? {}),
            liveConfirmed: mode === 'binance_live',
            symbol: activeSymbol.endsWith('USDT') ? activeSymbol : 'BTCUSDT',
            side,
            type: orderType,
            quantity: qty,
            price: orderType === 'LIMIT' ? px : undefined,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Binance emri reddedildi.');
        await syncBinanceAccount();
      }

      const estimatedPnl = side === 'SELL' ? Number(((px - activePrice * 0.996) * qty).toFixed(2)) : 0;
      onExecuteTrade({
        symbol: activeSymbol,
        side,
        orderType,
        quantity: qty,
        price: px,
        total: Number((qty * px).toFixed(2)),
        pnl: estimatedPnl,
        mode,
      });
      setOrderStatus(`${side} ${qty} ${activeSymbol} @ ${px} emri başarıyla işlendi.`);
    } catch (err) {
      setOrderStatus(err instanceof Error ? err.message : 'Emir gönderilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  const shownBalances = mode === 'paper' ? paperBalances : liveBalances;
  const totalPnl = trades.reduce((acc, tr) => acc + tr.pnl, 0);
  const wins = trades.filter((tr) => tr.pnl > 0).length;
  const closedCount = trades.filter((tr) => tr.pnl !== 0).length;
  const winRate = closedCount > 0 ? ((wins / closedCount) * 100).toFixed(1) : '0.0';

  // Simple SVG equity curve from trades
  const equityPoints = trades.slice().reverse().reduce<number[]>((acc, tr) => {
    const prev = acc.length > 0 ? acc[acc.length - 1] : 10000;
    acc.push(prev + tr.pnl);
    return acc;
  }, [10000]);
  const minEq = Math.min(...equityPoints);
  const maxEq = Math.max(...equityPoints);
  const eqRange = Math.max(maxEq - minEq, 1);

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4">
          <div className="text-xs text-slate-500">Aktif Hesap Modu</div>
          <div className="mt-1 text-base font-semibold">
            {mode === 'paper' ? t(language, 'paperAccount') : mode === 'binance_live' ? t(language, 'binanceLive') : t(language, 'binanceTestnet')}
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4">
          <div className="text-xs text-slate-500">Kümülatif Net PnL</div>
          <div className={`mt-1 text-base font-semibold font-mono tabular-nums ${totalPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
            {totalPnl >= 0 ? '+' : ''}${totalPnl.toFixed(2)}
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4">
          <div className="text-xs text-slate-500">Toplam İşlem / Win Rate</div>
          <div className="mt-1 text-base font-semibold font-mono tabular-nums">
            {trades.length} · {winRate}%
          </div>
        </div>
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4">
          <div className="text-xs text-slate-500">API Kasa Güvenliği</div>
          <div className="mt-1 flex items-center justify-between">
            <span className="text-sm font-medium text-emerald-500 flex items-center gap-1">
              <ShieldCheck className="w-4 h-4" />
              E2EE Şifreli
            </span>
            <button onClick={onOpenSecurityTab} className="text-xs text-sky-500 hover:underline">
              Ayarlar
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Order Ticket */}
        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">{t(language, 'placeOrder')}</h3>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
              className="text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1"
            >
              <option value="paper" className="dark:bg-slate-900">Paper (Demo)</option>
              <option value="binance_testnet" className="dark:bg-slate-900">Binance Testnet</option>
              <option value="binance_live" className="dark:bg-slate-900">Binance Spot Live</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSide('BUY')}
              className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                side === 'BUY'
                  ? 'bg-emerald-600 text-white'
                  : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t(language, 'buy')}
            </button>
            <button
              type="button"
              onClick={() => setSide('SELL')}
              className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                side === 'SELL'
                  ? 'bg-rose-600 text-white'
                  : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t(language, 'sell')}
            </button>
          </div>

          <form onSubmit={handlePlaceOrder} className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Sembol: <strong className="text-slate-900 dark:text-slate-100 font-mono">{activeSymbol}</strong></span>
              <span className="font-mono tabular-nums">{activePrice}</span>
            </div>

            <div className="flex gap-2">
              {(['MARKET', 'LIMIT'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setOrderType(tp)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border ${
                    orderType === tp
                      ? 'border-sky-500 text-sky-500 bg-sky-500/10'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  {tp}
                </button>
              ))}
            </div>

            {orderType === 'LIMIT' && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">Limit Fiyatı</label>
                <input
                  type="number"
                  step="any"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-500 mb-1">Miktar</label>
              <input
                type="number"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
              <span>Tahmini Tutar</span>
              <span>${((Number(quantity) || 0) * (orderType === 'LIMIT' ? Number(limitPrice) || 0 : activePrice)).toFixed(2)}</span>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`w-full py-2.5 rounded-lg text-xs font-semibold text-white transition-colors ${
                side === 'BUY' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              {submitting ? 'Gönderiliyor...' : `${side === 'BUY' ? 'ALIM' : 'SATIM'} Emrini Onayla`}
            </button>

            {orderStatus && (
              <div className="text-xs text-sky-500 pt-1">{orderStatus}</div>
            )}
          </form>
        </div>

        {/* Order Book + Equity Curve */}
        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 flex flex-col gap-4">
          <h3 className="text-sm font-semibold">{t(language, 'orderBook')} · {activeSymbol.endsWith('USDT') ? activeSymbol : 'BTCUSDT'}</h3>
          <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500 mb-1.5">Alış (Bid)</div>
              <div className="space-y-1">
                {orderBook.bids.length === 0 ? (
                  <div className="text-slate-500">Yükleniyor...</div>
                ) : (
                  orderBook.bids.map(([p, q], i) => (
                    <div key={i} className="flex justify-between text-emerald-500">
                      <span>{Number(p).toFixed(2)}</span>
                      <span className="text-slate-500">{Number(q).toFixed(4)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div>
              <div className="text-slate-500 mb-1.5">Satış (Ask)</div>
              <div className="space-y-1">
                {orderBook.asks.length === 0 ? (
                  <div className="text-slate-500">Yükleniyor...</div>
                ) : (
                  orderBook.asks.map(([p, q], i) => (
                    <div key={i} className="flex justify-between text-rose-500">
                      <span>{Number(p).toFixed(2)}</span>
                      <span className="text-slate-500">{Number(q).toFixed(4)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 mb-2">Portföy Performans Eğrisi ($)</div>
            <svg viewBox="0 0 300 80" className="w-full h-20 overflow-visible">
              <polyline
                fill="none"
                stroke="#0EA5E9"
                strokeWidth="2"
                points={equityPoints
                  .map((val, idx) => {
                    const x = equityPoints.length > 1 ? (idx / (equityPoints.length - 1)) * 300 : 150;
                    const y = 72 - ((val - minEq) / eqRange) * 64;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
            </svg>
          </div>
        </div>

        {/* Binance API Connection & Balances */}
        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-sky-500" />
              {t(language, 'balances')}
            </h3>
            {binanceCredentials && (
              <button
                onClick={() => void syncBinanceAccount()}
                disabled={loadingBinance}
                className="flex items-center gap-1 text-xs text-sky-500 hover:underline"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingBinance ? 'animate-spin' : ''}`} />
                Yenile
              </button>
            )}
          </div>

          <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 text-xs font-mono tabular-nums">
            {shownBalances.length === 0 && mode !== 'paper' && (
              <div className="py-3 text-center text-slate-500 font-sans">
                {loadingBinance ? 'Binance bakiyeleri güncelleniyor...' : 'Bakiyeler henüz alınamadı. Bağlantıyı ve API izinlerini kontrol edin.'}
              </div>
            )}
            {shownBalances.map((b) => (
              <div key={b.asset} className="py-1.5 flex items-center justify-between">
                <span className="font-semibold text-slate-900 dark:text-slate-100">{b.asset}</span>
                <span>
                  {Number(b.free).toFixed(4)}
                  {Number(b.locked) > 0 && <span className="text-slate-400"> ({Number(b.locked).toFixed(2)} kilitli)</span>}
                </span>
              </div>
            ))}
          </div>

          <form onSubmit={handleConnectBinance} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                {t(language, 'connectBinance')}
              </span>
              <select
                value={netInput}
                onChange={(e) => setNetInput(e.target.value as 'live' | 'testnet')}
                className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-1.5 py-0.5 text-xs"
              >
                <option value="testnet" className="dark:bg-slate-900">Testnet</option>
                <option value="live" className="dark:bg-slate-900">Live Spot</option>
              </select>
            </div>
            <input
              type="password"
              placeholder="Binance API Key"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs font-mono"
            />
            <input
              type="password"
              placeholder="Binance API Secret"
              value={apiSecretInput}
              onChange={(e) => setApiSecretInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs font-mono"
            />
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white text-xs font-medium"
            >
              Şifreli Kaydet ve Bakiyeleri Çek
            </button>
          </form>
        </div>
      </div>

      {/* Trade History Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4">
        <h3 className="text-sm font-semibold mb-3">{t(language, 'tradeHistory')}</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-4">Tarih</th>
                <th className="py-2 pr-4">Sembol</th>
                <th className="py-2 pr-4">Yön</th>
                <th className="py-2 pr-4">Tip</th>
                <th className="py-2 pr-4 text-right">Miktar</th>
                <th className="py-2 pr-4 text-right">Fiyat</th>
                <th className="py-2 pr-4 text-right">PnL ($)</th>
                <th className="py-2">Mod</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
              {trades.map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-2 pr-4 text-slate-500">{new Date(tr.createdAt).toLocaleString('tr-TR')}</td>
                  <td className="py-2 pr-4 font-semibold">{tr.symbol}</td>
                  <td className={`py-2 pr-4 font-semibold ${tr.side === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                    <span className="inline-flex items-center gap-1">
                      {tr.side === 'BUY' ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                      {tr.side}
                    </span>
                  </td>
                  <td className="py-2 pr-4">{tr.orderType}</td>
                  <td className="py-2 pr-4 text-right">{tr.quantity}</td>
                  <td className="py-2 pr-4 text-right">{tr.price}</td>
                  <td className={`py-2 pr-4 text-right ${tr.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {tr.pnl >= 0 ? '+' : ''}{tr.pnl.toFixed(2)}
                  </td>
                  <td className="py-2 font-sans text-slate-500">{tr.mode}</td>
                </tr>
              ))}
              {binanceTrades.map((bt) => (
                <tr key={`bn_${bt.id}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-2 pr-4 text-slate-500">{new Date(bt.time).toLocaleString('tr-TR')}</td>
                  <td className="py-2 pr-4 font-semibold">{bt.symbol}</td>
                  <td className={`py-2 pr-4 font-semibold ${bt.isBuyer ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {bt.isBuyer ? 'BUY' : 'SELL'}
                  </td>
                  <td className="py-2 pr-4">BINANCE</td>
                  <td className="py-2 pr-4 text-right">{Number(bt.qty).toFixed(4)}</td>
                  <td className="py-2 pr-4 text-right">{Number(bt.price).toFixed(2)}</td>
                  <td className="py-2 pr-4 text-right text-slate-500">-</td>
                  <td className="py-2 font-sans text-sky-500">binance_api</td>
                </tr>
              ))}
              {trades.length === 0 && binanceTrades.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center font-sans text-slate-500">
                    Henüz işlem kaydı bulunmuyor. Yukarıdan ilk emrinizi verebilirsiniz.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

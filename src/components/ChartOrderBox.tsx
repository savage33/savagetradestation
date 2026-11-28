import React, { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, X } from 'lucide-react';
import type { TradeRecord } from '../types/trading';

interface ChartOrderBoxProps {
  symbol: string;
  price: number;
  precision: number;
  hasBinanceCreds: boolean;
  onExecuteTrade: (trade: Omit<TradeRecord, 'id' | 'createdAt'>) => void;
  onSetOrderLevels?: (levels: { sl?: number; tp?: number }) => void;
  onClose: () => void;
}

export const ChartOrderBox: React.FC<ChartOrderBoxProps> = ({
  symbol,
  price,
  precision,
  hasBinanceCreds,
  onExecuteTrade,
  onSetOrderLevels,
  onClose,
}) => {
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [mode, setMode] = useState<'paper' | 'binance_testnet' | 'binance_live'>('paper');
  const [quantity, setQuantity] = useState(symbol.endsWith('USDT') ? '0.05' : '1000');
  const [limitPrice, setLimitPrice] = useState(String(price));
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    setLimitPrice(price.toFixed(precision));
  }, [price, precision, symbol]);

  useEffect(() => {
    onSetOrderLevels?.({
      sl: stopLoss ? Number(stopLoss) : undefined,
      tp: takeProfit ? Number(takeProfit) : undefined,
    });
  }, [stopLoss, takeProfit, onSetOrderLevels]);

  const execPrice = orderType === 'LIMIT' ? Number(limitPrice) || price : price;
  const qty = Number(quantity) || 0;
  const total = qty * execPrice;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (qty <= 0 || execPrice <= 0) {
      setStatus('Geçerli miktar ve fiyat girin.');
      return;
    }
    if (mode !== 'paper' && !hasBinanceCreds) {
      setStatus('Canlı/Testnet için Portföy sekmesinden Binance API bağlayın.');
      return;
    }

    const simulatedPnl = side === 'SELL' ? Number(((execPrice - price * 0.997) * qty).toFixed(2)) : 0;
    onExecuteTrade({
      symbol,
      side,
      orderType,
      quantity: qty,
      price: execPrice,
      total: Number(total.toFixed(2)),
      pnl: simulatedPnl,
      mode,
    });
    setStatus(`${side === 'BUY' ? 'AL' : 'SAT'} emri işlendi (${qty} ${symbol})`);
  };

  return (
    <div className="w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-3.5 flex flex-col gap-3 overflow-y-auto">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <div>
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">Alım / Satım Emri</div>
          <div className="text-[11px] font-mono text-slate-500">{symbol} · {price.toFixed(precision)}</div>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Buy / Sell Spread Tabs */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setSide('BUY')}
          className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
            side === 'BUY'
              ? 'bg-emerald-600 text-white'
              : 'border border-slate-200 dark:border-slate-800 text-slate-500'
          }`}
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
          AL (BUY)
        </button>
        <button
          type="button"
          onClick={() => setSide('SELL')}
          className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
            side === 'SELL'
              ? 'bg-rose-600 text-white'
              : 'border border-slate-200 dark:border-slate-800 text-slate-500'
          }`}
        >
          <ArrowDownRight className="w-3.5 h-3.5" />
          SAT (SELL)
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div className="flex gap-1.5">
          {(['MARKET', 'LIMIT'] as const).map((tp) => (
            <button
              key={tp}
              type="button"
              onClick={() => setOrderType(tp)}
              className={`flex-1 py-1.5 rounded-md font-medium border ${
                orderType === tp
                  ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500'
              }`}
            >
              {tp === 'MARKET' ? 'Piyasa' : 'Limit'}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-slate-500 mb-1">Hesap Modu</label>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5"
          >
            <option value="paper" className="dark:bg-slate-900">Paper Demo Hesabı</option>
            <option value="binance_testnet" className="dark:bg-slate-900">Binance Testnet</option>
            <option value="binance_live" className="dark:bg-slate-900">Binance Spot Live</option>
          </select>
        </div>

        {orderType === 'LIMIT' && (
          <div>
            <label className="block text-slate-500 mb-1">Limit Fiyatı</label>
            <input
              type="number"
              step="any"
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 font-mono tabular-nums"
            />
          </div>
        )}

        <div>
          <label className="block text-slate-500 mb-1">Miktar ({symbol.slice(0, 3)})</label>
          <input
            type="number"
            step="any"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 font-mono tabular-nums"
          />
          <div className="grid grid-cols-4 gap-1 mt-1.5">
            {['0.01', '0.05', '0.25', '1'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setQuantity(preset)}
                className="py-1 rounded border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 hover:text-sky-500"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-slate-500 mb-1">Take Profit</label>
            <input
              type="number"
              step="any"
              placeholder="Opsiyonel"
              value={takeProfit}
              onChange={(e) => setTakeProfit(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1.5 font-mono text-[11px] tabular-nums"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Stop Loss</label>
            <input
              type="number"
              step="any"
              placeholder="Opsiyonel"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1.5 font-mono text-[11px] tabular-nums"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between font-mono tabular-nums">
          <span className="font-sans text-slate-500">Emir Tutarı</span>
          <span className="font-semibold">${total.toFixed(2)}</span>
        </div>

        <button
          type="submit"
          className={`w-full py-2.5 rounded-lg text-xs font-semibold text-white transition-colors ${
            side === 'BUY' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
          }`}
        >
          {side === 'BUY' ? `${symbol} AL` : `${symbol} SAT`}
        </button>

        {status && <div className="text-[11px] text-sky-500">{status}</div>}
      </form>
    </div>
  );
};

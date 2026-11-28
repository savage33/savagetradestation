import React, { useState } from 'react';
import { Award, FileSpreadsheet, FileText } from 'lucide-react';
import type { AchievementBadge, AppLanguage, BinanceBalance, PriceAlert, TradeRecord } from '../types/trading';
import { exportReportExcel, exportReportPDF } from '../lib/reports';
import { t } from '../lib/i18n';

interface AchievementsReportsViewProps {
  language: AppLanguage;
  userName: string;
  badges: AchievementBadge[];
  trades: TradeRecord[];
  balances: BinanceBalance[];
  alerts: PriceAlert[];
}

const BADGE_CATALOG: Record<string, { title: string; desc: string; color: string }> = {
  first_workspace: {
    title: 'İlk Bulut Analizi',
    desc: 'Grafik çalışma alanını buluta senkronize etti.',
    color: '#0EA5E9',
  },
  custom_script: {
    title: 'Algoritma Mimarı',
    desc: 'Özel indikatör scripti çalıştırdı ve kaydetti.',
    color: '#A855F7',
  },
  first_trade: {
    title: 'Piyasa Katılımcısı',
    desc: 'İlk alım/satım işlemini başarıyla gerçekleştirdi.',
    color: '#10B981',
  },
  risk_guardian: {
    title: 'Risk Koruyucu',
    desc: 'Kritik fiyat veya haber alarmı tanımladı.',
    color: '#F59E0B',
  },
  vault_e2ee: {
    title: 'Uçtan Uca Kasa',
    desc: 'AES-256-GCM şifreli kasayı aktif hale getirdi.',
    color: '#14B8A6',
  },
  mfa_shield: {
    title: 'Çok Faktörlü Kalkan',
    desc: '2FA doğrulama güvenliğini etkinleştirdi.',
    color: '#3B82F6',
  },
};

export const AchievementsReportsView: React.FC<AchievementsReportsViewProps> = ({
  language,
  userName,
  badges,
  trades,
  balances,
  alerts,
}) => {
  const [reportTitle, setReportTitle] = useState('Aylık Portföy ve İşlem Analizi');
  const [includeTrades, setIncludeTrades] = useState(true);
  const [includeBalances, setIncludeBalances] = useState(true);
  const [includeAlerts, setIncludeAlerts] = useState(true);

  const closedTrades = trades.filter((tr) => tr.pnl !== 0);
  const wins = closedTrades.filter((tr) => tr.pnl > 0);
  const losses = closedTrades.filter((tr) => tr.pnl < 0);
  const grossWin = wins.reduce((acc, tr) => acc + tr.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, tr) => acc + tr.pnl, 0));
  const netPnl = trades.reduce((acc, tr) => acc + tr.pnl, 0);
  const winRate = closedTrades.length > 0 ? (wins.length / closedTrades.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 1.0;

  // Calculate Max Drawdown %
  let peak = 10000;
  let equity = 10000;
  let maxDd = 0;
  for (const tr of [...trades].reverse()) {
    equity += tr.pnl;
    if (equity > peak) peak = equity;
    const dd = ((peak - equity) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
  }

  // Group stats by symbol for statistical table
  const bySymbol = new Map<string, { count: number; volume: number; pnl: number; wins: number }>();
  for (const tr of trades) {
    const cur = bySymbol.get(tr.symbol) || { count: 0, volume: 0, pnl: 0, wins: 0 };
    cur.count += 1;
    cur.volume += tr.total;
    cur.pnl += tr.pnl;
    if (tr.pnl > 0) cur.wins += 1;
    bySymbol.set(tr.symbol, cur);
  }

  const reportPayload = {
    title: reportTitle,
    userName,
    includeTrades,
    includeBalances,
    includeAlerts,
    trades,
    balances,
    alerts,
    stats: {
      totalTrades: trades.length,
      winRate,
      netPnl,
      profitFactor,
      maxDrawdown: maxDd,
    },
  };

  return (
    <div className="space-y-4">
      {/* Achievement Badges Gallery */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Award className="w-4 h-4 text-amber-500" />
            {t(language, 'achievements')}
          </h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {badges.filter((b) => b.unlocked).length} / {Object.keys(BADGE_CATALOG).length} Kazanıldı
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Object.entries(BADGE_CATALOG).map(([key, meta]) => {
            const state = badges.find((b) => b.key === key);
            const unlocked = state?.unlocked ?? false;
            const progress = state?.progress ?? 0;
            return (
              <div
                key={key}
                className={`p-3.5 rounded-xl border transition-colors ${
                  unlocked
                    ? 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60'
                    : 'border-slate-200 dark:border-slate-800 opacity-65'
                }`}
              >
                <div className="flex items-start gap-3">
                  <svg viewBox="0 0 40 40" className="w-10 h-10 shrink-0">
                    <circle
                      cx="20"
                      cy="20"
                      r="17"
                      fill={unlocked ? meta.color : 'transparent'}
                      fillOpacity={unlocked ? 0.16 : 0}
                      stroke={unlocked ? meta.color : '#64748B'}
                      strokeWidth="2"
                    />
                    <path
                      d="M14 20l4 4 8-8"
                      fill="none"
                      stroke={unlocked ? meta.color : '#64748B'}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{meta.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{meta.desc}</div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${unlocked ? 100 : progress}%`, backgroundColor: meta.color }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Statistical Performance Table + Report Exporter */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <h3 className="text-sm font-semibold">{t(language, 'performanceTable')}</h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 font-sans">Win Rate</div>
              <div className="text-base font-semibold text-emerald-500 mt-1">{winRate.toFixed(1)}%</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 font-sans">Profit Factor</div>
              <div className="text-base font-semibold mt-1">{profitFactor.toFixed(2)}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 font-sans">Max Drawdown</div>
              <div className="text-base font-semibold text-rose-500 mt-1">{maxDd.toFixed(2)}%</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 font-sans">Net PnL</div>
              <div className={`text-base font-semibold mt-1 ${netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                ${netPnl.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-4">Parite / Sembol</th>
                  <th className="py-2 pr-4 text-right">İşlem Sayısı</th>
                  <th className="py-2 pr-4 text-right">Toplam Hacim ($)</th>
                  <th className="py-2 pr-4 text-right">Kazançlı İşlem</th>
                  <th className="py-2 text-right">Net PnL ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {Array.from(bySymbol.entries()).map(([sym, s]) => (
                  <tr key={sym}>
                    <td className="py-2 pr-4 font-semibold">{sym}</td>
                    <td className="py-2 pr-4 text-right">{s.count}</td>
                    <td className="py-2 pr-4 text-right">${s.volume.toFixed(2)}</td>
                    <td className="py-2 pr-4 text-right">{s.wins}</td>
                    <td className={`py-2 text-right ${s.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {s.pnl >= 0 ? '+' : ''}${s.pnl.toFixed(2)}
                    </td>
                  </tr>
                ))}
                {bySymbol.size === 0 && (
                  <tr>
                    <td colSpan={5} className="py-5 text-center font-sans text-slate-500">
                      İstatistik tablosu işlemleriniz arttıkça otomatik doldurulacaktır.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Custom PDF & Excel Report Exporter */}
        <div className="lg:col-span-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <h3 className="text-sm font-semibold">Özelleştirilebilir Rapor Dışa Aktarma</h3>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Rapor Başlığı</label>
            <input
              type="text"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeBalances} onChange={(e) => setIncludeBalances(e.target.checked)} />
              <span>Portföy Bakiyelerini Dahil Et</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeTrades} onChange={(e) => setIncludeTrades(e.target.checked)} />
              <span>İşlem Geçmişini Dahil Et</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={includeAlerts} onChange={(e) => setIncludeAlerts(e.target.checked)} />
              <span>Aktif Alarmları Dahil Et</span>
            </label>
          </div>

          <div className="flex flex-col gap-2 pt-2">
            <button
              onClick={() => exportReportPDF(reportPayload)}
              className="flex items-center justify-center gap-2 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition-colors"
            >
              <FileText className="w-4 h-4" />
              {t(language, 'exportPdf')}
            </button>
            <button
              onClick={() => void exportReportExcel(reportPayload)}
              className="flex items-center justify-center gap-2 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {t(language, 'exportExcel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

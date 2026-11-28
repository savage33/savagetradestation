import React, { useEffect, useState } from 'react';
import { Bell, ExternalLink, Newspaper, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { AlertType, AppLanguage, NewsArticle, PriceAlert } from '../types/trading';
import { t } from '../lib/i18n';
import { cacheGet, cacheSet } from '../lib/offlineCache';

interface AlertsNewsViewProps {
  language: AppLanguage;
  activeSymbol: string;
  activePrice: number;
  alerts: PriceAlert[];
  onCreateAlert: (alert: Omit<PriceAlert, 'id' | 'triggeredCount' | 'createdAt'>) => void;
  onToggleAlert: (id: string) => void;
  onDeleteAlert: (id: string) => void;
  onTriggerNotification: (title: string, body: string) => void;
}

export const AlertsNewsView: React.FC<AlertsNewsViewProps> = ({
  language,
  activeSymbol,
  activePrice,
  alerts,
  onCreateAlert,
  onToggleAlert,
  onDeleteAlert,
  onTriggerNotification,
}) => {
  const [symbol, setSymbol] = useState(activeSymbol);
  const [alertType, setAlertType] = useState<AlertType>('price_above');
  const [targetValue, setTargetValue] = useState(String(activePrice));
  const [keyword, setKeyword] = useState('FED');
  const [notifyPush, setNotifyPush] = useState(true);

  const [news, setNews] = useState<NewsArticle[]>([]);
  const [newsQuery, setNewsQuery] = useState('');
  const [aiSummary, setAiSummary] = useState('');
  const [loadingNews, setLoadingNews] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);

  const fetchNews = async () => {
    setLoadingNews(true);
    try {
      const res = await fetch(`/api/news?q=${encodeURIComponent(newsQuery)}`);
      if (res.ok) {
        const data = (await res.json()) as { items?: NewsArticle[] };
        const items = data.items || [];
        setNews(items);
        await cacheSet('cached_news', items);
        return;
      }
    } catch {
      // Fall back to offline cache
    } finally {
      setLoadingNews(false);
    }
    const cached = await cacheGet<NewsArticle[]>('cached_news');
    if (cached?.value) setNews(cached.value);
  };

  useEffect(() => {
    void fetchNews();
  }, []);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateAlert({
      symbol: alertType === 'keyword' ? 'NEWS' : symbol.toUpperCase(),
      alertType,
      targetValue: alertType === 'keyword' ? undefined : Number(targetValue),
      keyword: alertType === 'keyword' ? keyword.trim() : undefined,
      isActive: true,
      notifyPush,
    });
  };

  const handleAiFilter = async () => {
    if (news.length === 0) return;
    setAnalyzingAi(true);
    try {
      const watchedKeywords = alerts
        .filter((a) => a.isActive)
        .map((a) => a.keyword || a.symbol);
      const res = await fetch('/api/ai/analyze-news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          articles: news,
          keywords: watchedKeywords.length > 0 ? watchedKeywords : [activeSymbol, 'FED', 'BTC', 'ETF'],
          language,
        }),
      });
      const data = (await res.json()) as {
        marketPulseSummary?: string;
        items?: Array<{ id: string; impact: 'high' | 'medium' | 'low'; sentiment: 'bullish' | 'bearish' | 'neutral'; aiNote: string; matchedKeyword?: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'AI haber analizi başarısız.');
      setAiSummary(data.marketPulseSummary || '');

      const map = new Map((data.items || []).map((i) => [i.id, i]));
      const enriched = news.map((n) => {
        const ai = map.get(n.id);
        return ai ? { ...n, impact: ai.impact, sentiment: ai.sentiment, aiNote: ai.aiNote, matchedKeyword: ai.matchedKeyword } : n;
      });
      setNews(enriched);

      const highImpact = enriched.find((x) => x.impact === 'high');
      if (highImpact) {
        onTriggerNotification('Kritik Piyasa Haberi (AI)', highImpact.title);
      }
    } catch (err) {
      setAiSummary(err instanceof Error ? err.message : 'AI analizi yapılamadı.');
    } finally {
      setAnalyzingAi(false);
    }
  };

  const requestPushPermission = async () => {
    if ('Notification' in window) {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        onTriggerNotification('VetraTrade Bildirimleri Aktif', 'Kritik fiyat seviyeleri ve haber alarmları anlık bildirilecek.');
      }
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Price & Keyword Alerts */}
      <div className="lg:col-span-5 space-y-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-500" />
              Kritik Fiyat & Anahtar Kelime Alarmları
            </h3>
            <button
              onClick={() => void requestPushPermission()}
              className="text-xs text-sky-500 hover:underline"
            >
              Mobil Bildirim İzni Ver
            </button>
          </div>

          <form onSubmit={handleAdd} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Alarm Tipi</label>
                <select
                  value={alertType}
                  onChange={(e) => setAlertType(e.target.value as AlertType)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-2 text-xs"
                >
                  <option value="price_above" className="dark:bg-slate-900">Fiyat Üstüne Çıkarsa</option>
                  <option value="price_below" className="dark:bg-slate-900">Fiyat Altına Düşerse</option>
                  <option value="rsi_high" className="dark:bg-slate-900">RSI Üst Eşik (&gt;70)</option>
                  <option value="rsi_low" className="dark:bg-slate-900">RSI Alt Eşik (&lt;30)</option>
                  <option value="keyword" className="dark:bg-slate-900">Haber Anahtar Kelime</option>
                </select>
              </div>
              {alertType !== 'keyword' ? (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Sembol</label>
                  <input
                    type="text"
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Anahtar Kelime</label>
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="ör. FED, ETF, Halving"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-2 text-xs"
                  />
                </div>
              )}
            </div>

            {alertType !== 'keyword' && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">Hedef Değer</label>
                <input
                  type="number"
                  step="any"
                  value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            )}

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyPush}
                  onChange={(e) => setNotifyPush(e.target.checked)}
                />
                <span>Anlık Push Bildirimi Gönder</span>
              </label>
              <button
                type="submit"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                {t(language, 'createAlert')}
              </button>
            </div>
          </form>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 space-y-2.5">
          <h4 className="text-xs font-semibold text-slate-500">Kayıtlı Alarmlar ({alerts.length})</h4>
          {alerts.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center">Henüz alarm oluşturulmadı.</div>
          ) : (
            <div className="space-y-2">
              {alerts.map((al) => (
                <div
                  key={al.id}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                >
                  <div>
                    <div className="font-semibold font-mono">
                      {al.symbol} · {al.alertType === 'keyword' ? `"${al.keyword}"` : al.targetValue}
                    </div>
                    <div className="text-slate-500">
                      {al.alertType} · Tetiklenme: {al.triggeredCount}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onToggleAlert(al.id)}
                      className={`px-2 py-1 rounded text-xs font-medium ${
                        al.isActive ? 'text-emerald-500 bg-emerald-500/10' : 'text-slate-400 bg-slate-500/10'
                      }`}
                    >
                      {al.isActive ? 'Aktif' : 'Duraklatıldı'}
                    </button>
                    <button onClick={() => onDeleteAlert(al.id)} className="text-slate-400 hover:text-rose-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Live News Feed + AI Filter */}
      <div className="lg:col-span-7 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-sky-500" />
            Canlı Piyasa Haber Akışı
          </h3>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newsQuery}
              onChange={(e) => setNewsQuery(e.target.value)}
              placeholder="Kelime ara (BTC, FED...)"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs"
            />
            <button
              onClick={() => void fetchNews()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {loadingNews ? '...' : 'Yenile'}
            </button>
            <button
              onClick={() => void handleAiFilter()}
              disabled={analyzingAi}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {analyzingAi ? 'Süzülüyor...' : t(language, 'analyzeNewsAi')}
            </button>
          </div>
        </div>

        {aiSummary && (
          <div className="p-3 rounded-lg border border-sky-500/30 bg-sky-500/5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
            <strong className="text-sky-500">AI Piyasa Özeti:</strong> {aiSummary}
          </div>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto pr-1">
          {news.map((item) => (
            <article key={item.id} className="py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  {item.source} · {new Date(item.publishedAt).toLocaleString('tr-TR')}
                  {item.impact && ` · Etki: ${item.impact.toUpperCase()}`}
                  {item.sentiment && ` · ${item.sentiment.toUpperCase()}`}
                </span>
                {item.url && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-sky-500 hover:underline shrink-0"
                  >
                    Kaynak <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <h4 className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.title}</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.summary}</p>
              {item.aiNote && (
                <div className="text-xs text-sky-500 font-medium">AI Yorumu: {item.aiNote}</div>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
};

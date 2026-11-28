import React, { useState } from 'react';
import { BellPlus, Bot, Send, X } from 'lucide-react';
import type { AlertType, AppLanguage, ChatMessage } from '../types/trading';
import { t } from '../lib/i18n';

interface AIChatPanelProps {
  isOpen: boolean;
  onClose: () => void;
  language: AppLanguage;
  activeSymbol: string;
  activePrice: number;
  rsiValue?: number;
  sma20Value?: number;
  netPnl: number;
  winRate: number;
  onCreateExtractedAlert: (alert: {
    symbol: string;
    alertType: AlertType;
    targetValue?: number;
    keyword?: string;
  }) => void;
}

export const AIChatPanel: React.FC<AIChatPanelProps> = ({
  isOpen,
  onClose,
  language,
  activeSymbol,
  activePrice,
  rsiValue,
  sma20Value,
  netPnl,
  winRate,
  onCreateExtractedAlert,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        language === 'tr'
          ? `Merhaba! ${activeSymbol} şu an ${activePrice} seviyesinde. Teknik analiz isteyebilir, hedeflerinize göre risk önerisi alabilir veya "BTC 95000 altına düşerse hatırlat" gibi doğal komutlarla anlık alarm kurabilirsiniz.`
          : `Hello! ${activeSymbol} is currently at ${activePrice}. Ask for technical insights, portfolio guidance, or create symbol/keyword alerts using natural language.`,
      timestamp: Date.now(),
      suggestions:
        language === 'tr'
          ? [
              `${activeSymbol} için güncel RSI ve destek-direnç yorumu yap`,
              `${activeSymbol} fiyatı %3 düşerse bana hatırlatıcı kur`,
              `FED faiz ve ETF haberleri için anahtar kelime alarmı ekle`,
            ]
          : [
              `Analyze current RSI and key levels for ${activeSymbol}`,
              `Remind me if ${activeSymbol} drops 3%`,
              `Track FED rate and ETF breaking news`,
            ],
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || loading) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content,
      timestamp: Date.now(),
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!textOverride) setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: content,
          history: nextMessages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          context: {
            symbol: activeSymbol,
            price: activePrice,
            rsi14: rsiValue,
            sma20: sma20Value,
            netPnl,
            winRate,
            language,
          },
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        extractedAlerts?: Array<{
          symbol: string;
          alertType: AlertType;
          targetValue?: number;
          keyword?: string;
        }>;
        suggestedActions?: string[];
      };

      if (!res.ok) {
        throw new Error(data.error || 'AI servisine erişilemedi.');
      }

      const extracted = Array.isArray(data.extractedAlerts) ? data.extractedAlerts : [];
      for (const al of extracted) {
        if (al.symbol && al.alertType) {
          onCreateExtractedAlert(al);
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: data.reply || 'Analiz tamamlandı.',
          timestamp: Date.now(),
          alertsCreated: extracted.length,
          suggestions: data.suggestedActions,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content:
            err instanceof Error
              ? `Hata: ${err.message}`
              : 'Yapay zeka servisi şu anda yanıt veremiyor.',
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className="fixed right-0 top-14 bottom-0 z-40 w-full sm:w-[400px] border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] flex flex-col shadow-2xl">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-sky-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t(language, 'aiAssistant')}
          </h2>
        </div>
        <button
          onClick={onClose}
          aria-label="Kapat"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex items-center gap-2 font-mono tabular-nums">
        <span>{activeSymbol}</span>
        <span aria-hidden="true">·</span>
        <span>{activePrice}</span>
        {rsiValue !== undefined && (
          <>
            <span aria-hidden="true">·</span>
            <span>RSI {rsiValue.toFixed(1)}</span>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800'
              }`}
            >
              {m.content}
              {m.alertsCreated && m.alertsCreated > 0 ? (
                <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 text-xs text-emerald-500 font-medium">
                  <BellPlus className="w-3.5 h-3.5" />
                  <span>{m.alertsCreated} adet otomatik hatırlatıcı/alarm eklendi.</span>
                </div>
              ) : null}
            </div>
            {m.suggestions && m.suggestions.length > 0 && (
              <div className="mt-2 flex flex-col gap-1.5 w-full">
                {m.suggestions.map((s, idx) => (
                  <button
                    key={idx}
                    onClick={() => void sendMessage(s)}
                    className="text-left text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500/50 hover:text-sky-500 transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="text-xs text-slate-500 font-mono">Analiz hazırlanıyor...</div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t(language, 'aiPlaceholder')}
          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="p-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white transition-colors"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
};

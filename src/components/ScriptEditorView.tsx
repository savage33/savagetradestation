import React, { useState } from 'react';
import { Code2, Lock, Play, Plus, Save, Trash2 } from 'lucide-react';
import type { AppLanguage, Candle, CustomScript } from '../types/trading';
import { DEFAULT_SCRIPT_TEMPLATES, executeCustomScript, type ScriptRunResult } from '../lib/indicators';
import { t } from '../lib/i18n';

interface ScriptEditorViewProps {
  language: AppLanguage;
  symbol: string;
  candles: Candle[];
  scripts: CustomScript[];
  activeScriptResult: ScriptRunResult | null;
  e2eeUnlocked: boolean;
  onApplyScriptResult: (result: ScriptRunResult | null) => void;
  onSaveScript: (script: CustomScript) => void;
  onDeleteScript: (id: string) => void;
}

export const ScriptEditorView: React.FC<ScriptEditorViewProps> = ({
  language,
  symbol,
  candles,
  scripts,
  activeScriptResult,
  e2eeUnlocked,
  onApplyScriptResult,
  onSaveScript,
  onDeleteScript,
}) => {
  const [selectedId, setSelectedId] = useState<string>(scripts[0]?.id || DEFAULT_SCRIPT_TEMPLATES[0].id);
  const [title, setTitle] = useState<string>(scripts[0]?.title || DEFAULT_SCRIPT_TEMPLATES[0].title);
  const [code, setCode] = useState<string>(scripts[0]?.code || DEFAULT_SCRIPT_TEMPLATES[0].code);
  const [encryptOnSave, setEncryptOnSave] = useState<boolean>(false);
  const [localResult, setLocalResult] = useState<ScriptRunResult | null>(activeScriptResult);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const handleLoadTemplate = (tpl: { id: string; title: string; code: string }) => {
    setSelectedId(tpl.id);
    setTitle(tpl.title);
    setCode(tpl.code);
    setStatusMsg('');
  };

  const handleRun = () => {
    const res = executeCustomScript(code, candles);
    setLocalResult(res);
    onApplyScriptResult(res);
    setStatusMsg(res.error ? res.error : `${symbol} grafiğine ${res.plots.length} çizgi ve ${res.signals.length} sinyal uygulandı.`);
  };

  const handleSave = () => {
    const id = selectedId.startsWith('usr_') ? selectedId : `usr_${Date.now()}`;
    const item: CustomScript = {
      id,
      title: title.trim() || 'Özel Gösterge',
      code,
      isEncrypted: encryptOnSave && e2eeUnlocked,
      isActive: true,
      updatedAt: Date.now(),
    };
    setSelectedId(id);
    onSaveScript(item);
    setStatusMsg('Script yerel önbelleğe ve buluta yedeklendi.');
  };

  const lineCount = code.split('\n').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
      {/* Left column: Saved scripts & templates */}
      <div className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Kayıtlı Scriptler</h3>
          <button
            onClick={() =>
              handleLoadTemplate({
                id: `usr_${Date.now()}`,
                title: 'Yeni Strateji',
                code: `// VetraScript API: sma(n), ema(n), rsi(n), bollinger(n, mult), macd(), atr(n)\nconst s = sma(20);\nplot("SMA 20", s, "#38BDF8");\nlog("Hazır: " + candles.length + " mum yüklendi.");`,
              })
            }
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-500"
          >
            <Plus className="w-3.5 h-3.5" />
            Yeni
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs text-slate-500 font-medium pb-1">Kullanıcı Scriptleri</div>
          {scripts.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">Henüz kayıtlı script yok.</div>
          ) : (
            scripts.map((sc) => (
              <div
                key={sc.id}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-xs border cursor-pointer transition-colors ${
                  selectedId === sc.id
                    ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
                onClick={() => handleLoadTemplate(sc)}
              >
                <span className="truncate font-medium flex items-center gap-1.5">
                  {sc.isEncrypted && <Lock className="w-3 h-3 text-emerald-500 shrink-0" />}
                  {sc.title}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteScript(sc.id);
                  }}
                  className="text-slate-400 hover:text-rose-500 p-0.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs text-slate-500 font-medium pb-1">Hazır Şablonlar</div>
          {DEFAULT_SCRIPT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              onClick={() => handleLoadTemplate(tpl)}
              className="w-full text-left px-2.5 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-sky-500/50 transition-colors"
            >
              {tpl.title}
            </button>
          ))}
        </div>

        <div className="mt-auto pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 space-y-1 font-mono">
          <div className="font-sans font-medium text-slate-700 dark:text-slate-300">Kullanılabilir API</div>
          <div>sma(period), ema(period)</div>
          <div>rsi(period), atr(period)</div>
          <div>bollinger(period, mult)</div>
          <div>plot(name, series, color)</div>
          <div>signal(time, "BUY"|"SELL", price)</div>
        </div>
      </div>

      {/* Main Editor & Backtest Results */}
      <div className="lg:col-span-9 flex flex-col gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Code2 className="w-4 h-4 text-sky-500 shrink-0" />
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full max-w-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={encryptOnSave}
                  disabled={!e2eeUnlocked}
                  onChange={(e) => setEncryptOnSave(e.target.checked)}
                  className="rounded border-slate-400"
                />
                <span>E2EE Şifreli Kaydet {!e2eeUnlocked && '(Kasa Kilitli)'}</span>
              </label>

              <button
                onClick={handleSave}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {t(language, 'saveScript')}
              </button>

              <button
                onClick={handleRun}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {t(language, 'runScript')}
              </button>
            </div>
          </div>

          <div className="relative flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080C14] overflow-hidden">
            <div className="select-none py-3 px-2.5 text-right text-xs font-mono text-slate-400 border-r border-slate-200 dark:border-slate-800 leading-6">
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              rows={15}
              className="w-full p-3 bg-transparent font-mono text-xs leading-6 text-slate-800 dark:text-slate-100 focus:outline-none resize-y"
            />
          </div>

          {statusMsg && (
            <div className={`text-xs font-medium ${localResult?.error ? 'text-rose-500' : 'text-emerald-500'}`}>
              {statusMsg}
            </div>
          )}
        </div>

        {/* Execution Metrics & Console */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5">
            <div className="text-xs text-slate-500">Sembol & Veri</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums">
              {symbol} · {candles.length} mum
            </div>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5">
            <div className="text-xs text-slate-500">Backtest İşlem</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums">
              {localResult?.tradeCount ?? 0} işlem
            </div>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5">
            <div className="text-xs text-slate-500">Başarı Oranı (Win Rate)</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums text-emerald-500">
              {localResult ? `${localResult.winRate}%` : '-'}
            </div>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5">
            <div className="text-xs text-slate-500">Simüle Getiri</div>
            <div
              className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                (localResult?.totalReturnPct ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {localResult ? `${localResult.totalReturnPct >= 0 ? '+' : ''}${localResult.totalReturnPct}%` : '-'}
            </div>
          </div>
        </div>

        {localResult && localResult.logs.length > 0 && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-3.5">
            <div className="text-xs font-medium text-slate-500 mb-2">Script Konsol Çıktısı</div>
            <div className="font-mono text-xs space-y-1 text-slate-700 dark:text-slate-300">
              {localResult.logs.map((l, idx) => (
                <div key={idx}>{l}</div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

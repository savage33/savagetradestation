import React, { useState } from 'react';
import { Check, Code2, Layers, Lock, Play, Plus, Save, Trash2 } from 'lucide-react';
import type { AppLanguage, Candle, CustomScript } from '../types/trading';
import { DEFAULT_SCRIPT_TEMPLATES, executeCustomScript, type ScriptRunResult } from '../lib/indicators';
import { executePythonScript, PYTHON_SCRIPT_TEMPLATES } from '../lib/pythonEngine';
import { t } from '../lib/i18n';

interface ScriptEditorViewProps {
  language: AppLanguage;
  ownerLabel?: string;
  symbol: string;
  candles: Candle[];
  scripts: CustomScript[];
  activeScriptIds?: string[];
  activeScriptResult: ScriptRunResult | null;
  e2eeUnlocked: boolean;
  onApplyScriptResult: (result: ScriptRunResult | null, meta?: { id: string; title: string; language: 'python' | 'javascript'; code: string }) => void;
  onToggleScriptOnChart?: (id: string) => void;
  onSaveScript: (script: CustomScript) => void;
  onDeleteScript: (id: string) => void;
}

export const ScriptEditorView: React.FC<ScriptEditorViewProps> = ({
  language,
  ownerLabel,
  symbol,
  candles,
  scripts,
  activeScriptIds = [],
  activeScriptResult,
  e2eeUnlocked,
  onApplyScriptResult,
  onToggleScriptOnChart,
  onSaveScript,
  onDeleteScript,
}) => {
  const [scriptLang, setScriptLang] = useState<'python' | 'javascript'>(
    scripts[0]?.language || 'python'
  );
  const [selectedId, setSelectedId] = useState<string>(
    scripts[0]?.id || PYTHON_SCRIPT_TEMPLATES[0].id
  );
  const [title, setTitle] = useState<string>(
    scripts[0]?.title || PYTHON_SCRIPT_TEMPLATES[0].title
  );
  const [code, setCode] = useState<string>(
    scripts[0]?.code || PYTHON_SCRIPT_TEMPLATES[0].code
  );
  const [encryptOnSave, setEncryptOnSave] = useState<boolean>(false);
  const [localResult, setLocalResult] = useState<ScriptRunResult | null>(activeScriptResult);
  const [statusMsg, setStatusMsg] = useState<string>('');

  // Sync editor cleanly when user signs in/out or deletes active script
  React.useEffect(() => {
    setLocalResult(activeScriptResult);
  }, [activeScriptResult]);

  React.useEffect(() => {
    const matched = scripts.find((s) => s.id === selectedId);
    if (matched) {
      if (matched.language) setScriptLang(matched.language);
      setTitle(matched.title);
      setCode(matched.code);
    } else if (selectedId.startsWith('usr_') && scripts.length > 0) {
      const first = scripts[0];
      setSelectedId(first.id);
      setTitle(first.title);
      setCode(first.code);
      setScriptLang(first.language || 'python');
    } else if (selectedId.startsWith('usr_') && scripts.length === 0) {
      const tpl = PYTHON_SCRIPT_TEMPLATES[0];
      setSelectedId(tpl.id);
      setTitle(tpl.title);
      setCode(tpl.code);
      setScriptLang('python');
    }
  }, [scripts, selectedId]);

  const handleLoadTemplate = (tpl: { id: string; title: string; code: string; language?: 'python' | 'javascript' }) => {
    setSelectedId(tpl.id);
    setTitle(tpl.title);
    setCode(tpl.code);
    if (tpl.language) setScriptLang(tpl.language);
    setStatusMsg('');
  };

  const handleRun = () => {
    const res =
      scriptLang === 'python'
        ? executePythonScript(code, candles)
        : executeCustomScript(code, candles);
    setLocalResult(res);
    onApplyScriptResult(res, { id: selectedId, title, language: scriptLang, code });
    setStatusMsg(
      res.error
        ? res.error
        : `${symbol} grafiğine ${scriptLang === 'python' ? 'Python' : 'JS'} ile ${res.plots.length} çizgi ve ${res.signals.length} sinyal uygulandı.`
    );
  };

  const handleSave = () => {
    const id = selectedId.startsWith('usr_') ? selectedId : `usr_${Date.now()}`;
    const item: CustomScript = {
      id,
      title: title.trim() || 'Özel Python Stratejisi',
      language: scriptLang,
      code,
      isEncrypted: encryptOnSave && e2eeUnlocked,
      isActive: true,
      updatedAt: Date.now(),
    };
    setSelectedId(id);
    onSaveScript(item);
    setStatusMsg('Script hesabınıza ve yerel önbelleğe kaydedildi.');
  };

  const lineCount = code.split('\n').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
      {/* Left column: Saved scripts & Python templates */}
      <div className="lg:col-span-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Python & Scriptler</h3>
            {ownerLabel && <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{ownerLabel}</div>}
          </div>
          <button
            onClick={() =>
              handleLoadTemplate({
                id: `usr_${Date.now()}`,
                title: scriptLang === 'python' ? 'Yeni Python Stratejisi' : 'Yeni JS Stratejisi',
                language: scriptLang,
                code:
                  scriptLang === 'python'
                    ? `# VetraPy API: sma(n), ema(n), rsi(n), bollinger(n, mult), macd(), atr(n)\ns = sma(20)\nplot("SMA 20", s, "#38BDF8")\nprint(f"Hazır: {len(candles)} mum, son fiyat: {closes[-1]}")`
                    : `// VetraScript JS API\nconst s = sma(20);\nplot("SMA 20", s, "#38BDF8");\nlog("Hazır: " + candles.length);`,
              })
            }
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-500"
          >
            <Plus className="w-3.5 h-3.5" />
            Yeni
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs text-slate-500 font-medium pb-1">Kişisel Scriptlerim ({scripts.length})</div>
          {scripts.length === 0 ? (
            <div className="text-xs text-slate-500 py-2">Henüz kayıtlı script yok.</div>
          ) : (
            scripts.map((sc) => {
              const activeOnChart = activeScriptIds.includes(sc.id);
              return (
                <div
                  key={sc.id}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-xs border cursor-pointer transition-colors ${
                    selectedId === sc.id
                      ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                  onClick={() => handleLoadTemplate(sc)}
                >
                  <span className="truncate font-medium flex items-center gap-1.5 flex-1 min-w-0 pr-1">
                    {sc.isEncrypted && <Lock className="w-3 h-3 text-emerald-500 shrink-0" />}
                    <span className="truncate">{sc.title}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {onToggleScriptOnChart && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleScriptOnChart(sc.id);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                          activeOnChart
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 hover:bg-rose-500/20 hover:text-rose-400'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-sky-500/20 hover:text-sky-400'
                        }`}
                        title={activeOnChart ? 'Grafikten Çıkar' : 'Grafiğe Ekle'}
                      >
                        {activeOnChart ? '✓ Grafikte' : '+ Ekle'}
                      </button>
                    )}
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
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs text-slate-500 font-medium pb-1">Python Şablonları</div>
          {PYTHON_SCRIPT_TEMPLATES.map((tpl) => {
            const activeOnChart = activeScriptIds.includes(tpl.id);
            return (
              <div
                key={tpl.id}
                onClick={() => handleLoadTemplate(tpl)}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors ${
                  selectedId === tpl.id
                    ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-sky-500/50'
                }`}
              >
                <span className="truncate pr-1">{tpl.title.replace(/^Python:\s*/, '')}</span>
                {onToggleScriptOnChart && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleScriptOnChart(tpl.id);
                    }}
                    className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      activeOnChart
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 hover:bg-rose-500/20 hover:text-rose-400'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-sky-500/20 hover:text-sky-400'
                    }`}
                    title={activeOnChart ? 'Grafikten Çıkar' : 'Grafiğe Ekle'}
                  >
                    {activeOnChart ? '✓ Grafikte' : '+ Ekle'}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs text-slate-500 font-medium pb-1">JavaScript Şablonları</div>
          {DEFAULT_SCRIPT_TEMPLATES.map((tpl) => {
            const activeOnChart = activeScriptIds.includes(tpl.id);
            return (
              <div
                key={tpl.id}
                onClick={() => handleLoadTemplate({ ...tpl, language: 'javascript' })}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer transition-colors ${
                  selectedId === tpl.id
                    ? 'border-sky-500 bg-sky-500/10 text-sky-500'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-sky-500/50'
                }`}
              >
                <span className="truncate pr-1">{tpl.title}</span>
                {onToggleScriptOnChart && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleScriptOnChart(tpl.id);
                    }}
                    className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      activeOnChart
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 hover:bg-rose-500/20 hover:text-rose-400'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-sky-500/20 hover:text-sky-400'
                    }`}
                    title={activeOnChart ? 'Grafikten Çıkar' : 'Grafiğe Ekle'}
                  >
                    {activeOnChart ? '✓ Grafikte' : '+ Ekle'}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-auto pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 space-y-1 font-mono">
          <div className="font-sans font-medium text-slate-700 dark:text-slate-300">Python API</div>
          <div>candles, closes, highs, lows</div>
          <div>sma(n), ema(n), rsi(n), atr(n)</div>
          <div>bollinger(n, mult), macd()</div>
          <div>plot(name, series, color)</div>
          <div>signal(time, "BUY"|"SELL", px)</div>
          <div>print(f"...") · find_candle(t)</div>
        </div>
      </div>

      {/* Main Editor & Backtest Results */}
      <div className="lg:col-span-9 flex flex-col gap-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[220px]">
              <Code2 className="w-4 h-4 text-sky-500 shrink-0" />
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full max-w-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs">
                {(['python', 'javascript'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setScriptLang(lang)}
                    className={`px-2.5 py-1 rounded-md font-medium capitalize transition-colors ${
                      scriptLang === lang
                        ? 'bg-white dark:bg-slate-800 text-sky-500 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {lang === 'python' ? 'Python' : 'JS'}
                  </button>
                ))}
              </div>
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

              {onToggleScriptOnChart && (
                <button
                  type="button"
                  onClick={() => onToggleScriptOnChart(selectedId)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    activeScriptIds.includes(selectedId)
                      ? 'bg-rose-500/15 border border-rose-500/40 text-rose-400 hover:bg-rose-500/25'
                      : 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
                  }`}
                  title={activeScriptIds.includes(selectedId) ? 'Bu scripti grafikten kaldır' : 'Bu scripti grafiğe ekle'}
                >
                  {activeScriptIds.includes(selectedId) ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Grafikten Çıkar
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      Grafiğe Ekle
                    </>
                  )}
                </button>
              )}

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
            <div className="text-xs text-slate-500">Dil & Veri</div>
            <div className="mt-1 text-base font-semibold font-mono tabular-nums">
              {scriptLang === 'python' ? 'Python' : 'JS'} · {candles.length} mum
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
            <div className="text-xs font-medium text-slate-500 mb-2">Python / Script Konsol Çıktısı</div>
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

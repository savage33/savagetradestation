import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ onOpenMobileCenter?: () => void }> = ({ onOpenMobileCenter }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="flex items-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Android / Uygulama Kur
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-3.5 h-3.5" />
          iOS Kurulum
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
              <h3 className="text-base font-semibold">iPhone / iPad Ana Ekrana Ekle</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                1. Safari alt çubuğundaki <strong>Paylaş</strong> simgesine dokunun.<br />
                2. Aşağı kaydırıp <strong>Ana Ekrana Ekle</strong> seçeneğine basın.
              </p>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-lg bg-slate-900 dark:bg-slate-800 py-2 text-sm font-medium text-white"
              >
                Kapat
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (onOpenMobileCenter) {
    return (
      <button
        onClick={onOpenMobileCenter}
        className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
      >
        <Smartphone className="w-3.5 h-3.5" />
        Android İndir
      </button>
    );
  }

  return null;
};

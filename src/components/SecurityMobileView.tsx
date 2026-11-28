import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  BatteryCharging,
  Database,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { AppLanguage, UserPreferences } from '../types/trading';
import { buildOtpAuthUri, generateBackupCodes, generateTotpSecret, verifyTotpCode } from '../lib/crypto';
import { clearOfflineCache, listCachedKeys } from '../lib/offlineCache';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useBatteryStatus } from '../hooks/useBatteryStatus';
import { t } from '../lib/i18n';

interface SecurityMobileViewProps {
  language: AppLanguage;
  userEmail: string;
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  e2eeUnlocked: boolean;
  hasVaultBlob: boolean;
  onSetupOrUnlockVault: (passphrase: string) => Promise<boolean>;
  onLockVault: () => void;
  totpEnabled: boolean;
  onEnableTotp: (secret: string, backupCodes: string[]) => Promise<void>;
  onDisableTotp: () => Promise<void>;
}

export const SecurityMobileView: React.FC<SecurityMobileViewProps> = ({
  language,
  userEmail,
  preferences,
  onUpdatePreferences,
  e2eeUnlocked,
  hasVaultBlob,
  onSetupOrUnlockVault,
  onLockVault,
  totpEnabled,
  onEnableTotp,
  onDisableTotp,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [vaultMsg, setVaultMsg] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQrDataUrl, setTotpQrDataUrl] = useState('');
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [totpMsg, setTotpMsg] = useState('');

  const [cachedKeys, setCachedKeys] = useState<Array<{ key: string; savedAt: number }>>([]);
  const [mobileQrDataUrl, setMobileQrDataUrl] = useState('');
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { batteryLevel, isCharging } = useBatteryStatus();

  useEffect(() => {
    void listCachedKeys().then(setCachedKeys);
    void QRCode.toDataURL(window.location.origin, { width: 160, margin: 1 }).then(setMobileQrDataUrl);
  }, []);

  const handleVaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 6) {
      setVaultMsg('Şifreleme anahtarı en az 6 karakter olmalıdır.');
      return;
    }
    const ok = await onSetupOrUnlockVault(passphrase);
    if (ok) {
      setVaultMsg('AES-256-GCM Uçtan Uca Şifreli Kasa açıldı.');
      setPassphrase('');
    } else {
      setVaultMsg('Parola doğrulanamadı.');
    }
  };

  const startTotpSetup = async () => {
    if (!e2eeUnlocked) {
      setTotpMsg('TOTP kurmadan önce kasa parolanızla kasayı açın.');
      return;
    }
    const sec = generateTotpSecret();
    setTotpSecret(sec);
    const uri = buildOtpAuthUri(userEmail || 'trader@vetratrade', sec);
    const qr = await QRCode.toDataURL(uri, { width: 180, margin: 1 });
    setTotpQrDataUrl(qr);
    setBackupCodes(generateBackupCodes());
    setTotpMsg('QR kodu Google Authenticator veya Authy ile tarayın ve 6 haneli kodu girin.');
  };

  const confirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await verifyTotpCode(totpSecret, totpCodeInput);
    if (!ok) {
      setTotpMsg('Geçersiz 6 haneli kod. Cihaz saatinizi kontrol edip tekrar deneyin.');
      return;
    }
    await onEnableTotp(totpSecret, backupCodes);
    setTotpMsg('Çok Faktörlü Doğrulama (2FA) başarıyla aktif edildi!');
    setTotpSecret('');
    setTotpQrDataUrl('');
    setTotpCodeInput('');
  };

  const downloadAndroidManifestShortcut = () => {
    const config = {
      appName: 'VetraTrade Terminal',
      packageId: 'com.vetratrade.terminal.twa',
      hostUrl: window.location.origin,
      displayMode: 'standalone',
      themeColor: '#0B0F17',
      notificationsEnabled: true,
      offlineMode: true,
    };
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'VetraTrade_Android_TWA_Config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: E2EE Vault & 2FA */}
      <div className="lg:col-span-6 space-y-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              {e2eeUnlocked ? <Unlock className="w-4 h-4 text-emerald-500" /> : <Lock className="w-4 h-4 text-amber-500" />}
              Uçtan Uca Şifreleme (AES-256-GCM) Kasası
            </h3>
            <span className={`text-xs font-medium ${e2eeUnlocked ? 'text-emerald-500' : 'text-amber-500'}`}>
              {e2eeUnlocked ? 'Kasa Açık' : hasVaultBlob ? 'Kilitli' : 'Kurulmadı'}
            </span>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Binance API anahtarlarınız, analiz notlarınız ve özel scriptleriniz tarayıcınızdan çıkmadan PBKDF2 + AES-256-GCM ile şifrelenir. Bulut veritabanı yalnızca şifreli veriyi saklar.
          </p>

          {!e2eeUnlocked ? (
            <form onSubmit={handleVaultSubmit} className="flex items-center gap-2">
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={hasVaultBlob ? 'Kasa parolanızı girin...' : 'Yeni E2EE kasa parolası belirleyin...'}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium whitespace-nowrap"
              >
                {hasVaultBlob ? t(language, 'unlockVault') : 'Kasayı Oluştur'}
              </button>
            </form>
          ) : (
            <button
              onClick={onLockVault}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Kasayı Kilitle
            </button>
          )}
          {vaultMsg && <div className="text-xs text-sky-500">{vaultMsg}</div>}
        </div>

        {/* 2FA TOTP MFA */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-500" />
              Çok Faktörlü Doğrulama (2FA / TOTP)
            </h3>
            <span className={`text-xs font-medium ${totpEnabled ? 'text-emerald-500' : 'text-slate-500'}`}>
              {totpEnabled ? 'Aktif' : 'Pasif'}
            </span>
          </div>

          {!totpEnabled && !totpQrDataUrl && (
            <button
              onClick={() => void startTotpSetup()}
              disabled={!e2eeUnlocked}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white text-xs font-medium"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {t(language, 'enable2fa')}
            </button>
          )}

          {totpQrDataUrl && (
            <form onSubmit={confirmTotp} className="space-y-3 pt-2">
              <div className="flex flex-col sm:flex-row gap-4 items-center">
                <img src={totpQrDataUrl} alt="2FA QR Kodu" className="w-36 h-36 rounded-lg bg-white p-2 border border-slate-200" />
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="text-slate-500">Manuel Kurulum Anahtarı:</div>
                    <div className="font-mono font-semibold select-all text-slate-900 dark:text-slate-100">{totpSecret}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Kurtarma Kodları:</div>
                    <div className="font-mono text-[11px] grid grid-cols-2 gap-1 mt-1">
                      {backupCodes.map((c) => (
                        <span key={c}>{c}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={totpCodeInput}
                  onChange={(e) => setTotpCodeInput(e.target.value)}
                  placeholder="6 haneli doğrulama kodu"
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs font-mono"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium">
                  Doğrula ve Aç
                </button>
              </div>
            </form>
          )}

          {totpEnabled && (
            <button
              onClick={() => void onDisableTotp()}
              className="px-3.5 py-2 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-medium hover:bg-rose-500/10"
            >
              2FA Korumasını Devre Dışı Bırak
            </button>
          )}

          {totpMsg && <div className="text-xs text-sky-500">{totpMsg}</div>}
        </div>
      </div>

      {/* Right: Interface Customization, Low Battery, Offline Cache & Android */}
      <div className="lg:col-span-6 space-y-4">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <h3 className="text-sm font-semibold">Arayüz, Çoklu Dil & Düşük Pil Optimizasyonu</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-500 mb-1">Arayüz Dili</label>
              <select
                value={preferences.language}
                onChange={(e) => onUpdatePreferences({ language: e.target.value as AppLanguage })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2"
              >
                <option value="tr" className="dark:bg-slate-900">Türkçe (TR)</option>
                <option value="en" className="dark:bg-slate-900">English (EN)</option>
                <option value="de" className="dark:bg-slate-900">Deutsch (DE)</option>
                <option value="es" className="dark:bg-slate-900">Español (ES)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Tema Modu</label>
              <select
                value={preferences.theme}
                onChange={(e) => onUpdatePreferences({ theme: e.target.value as 'dark' | 'light' })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2"
              >
                <option value="dark" className="dark:bg-slate-900">{t(language, 'darkMode')}</option>
                <option value="light" className="dark:bg-slate-900">{t(language, 'lightMode')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <span>Yükseliş Mum Rengi</span>
              <input
                type="color"
                value={preferences.upColor}
                onChange={(e) => onUpdatePreferences({ upColor: e.target.value })}
                className="w-7 h-6 bg-transparent cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <span>Düşüş Mum Rengi</span>
              <input
                type="color"
                value={preferences.downColor}
                onChange={(e) => onUpdatePreferences({ downColor: e.target.value })}
                className="w-7 h-6 bg-transparent cursor-pointer"
              />
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
              <span className="flex items-center gap-2">
                <BatteryCharging className="w-4 h-4 text-emerald-500" />
                <span>
                  {t(language, 'lowBattery')}
                  {batteryLevel !== null && ` (Pil: %${batteryLevel}${isCharging ? ' · Şarjda' : ''})`}
                </span>
              </span>
              <input
                type="checkbox"
                checked={preferences.batterySaver}
                onChange={(e) => onUpdatePreferences({ batterySaver: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
              <span>Grafik Izgarasını (Grid) Göster</span>
              <input
                type="checkbox"
                checked={preferences.showGrid}
                onChange={(e) => onUpdatePreferences({ showGrid: e.target.checked })}
              />
            </label>
          </div>
        </div>

        {/* Android Download & Offline Cache */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-sky-500" />
              {t(language, 'androidInstall')}
            </h3>
            <span className="text-xs text-slate-500">
              {isInstalled ? 'Yüklü (Standalone)' : 'WebAPK & TWA Hazır'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 items-center">
            {mobileQrDataUrl && (
              <img
                src={mobileQrDataUrl}
                alt="Android Hızlı Kurulum QR"
                className="w-28 h-28 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0"
              />
            )}
            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300 flex-1">
              <p>
                Android telefonunuzda Chrome ile açıp tek dokunuşla yerel uygulama (WebAPK) olarak yükleyebilir veya TWA paket yapılandırmasını indirebilirsiniz.
              </p>
              <div className="flex flex-wrap gap-2">
                {isInstallable && (
                  <button
                    onClick={() => void install()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Cihaza Kur
                  </button>
                )}
                {isIOS && (
                  <span className="text-sky-500 font-medium">Safari: Paylaş → Ana Ekrana Ekle</span>
                )}
                <button
                  onClick={downloadAndroidManifestShortcut}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Android TWA Paketi İndir
                </button>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <Database className="w-3.5 h-3.5 text-emerald-500" />
                Çevrimdışı Yerel Önbellek ({cachedKeys.length} kayıtlı veri seti)
              </span>
              <button
                onClick={() => void clearOfflineCache().then(() => setCachedKeys([]))}
                className="flex items-center gap-1 text-rose-500 hover:underline"
              >
                <Trash2 className="w-3 h-3" />
                Önbelleği Temizle
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { Smartphone, Download, X, CheckCircle2, AlertTriangle, Copy, Check } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export const InstallPWAModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const { canDirectInstall, isInstalled, isIOS, isInAppBrowser, appUrl, triggerInstall } = usePWAInstall();
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleInstallClick = async () => {
    const result = await triggerInstall();
    if (result === 'accepted') {
      onClose();
    } else if (result === 'unavailable') {
      if (isIOS) {
        alert('On iPhone/iPad: Open this link in Safari, tap Share (⎋) at the bottom, then tap "Add to Home Screen".');
      } else {
        alert('Tap the Chrome menu (⋮) in the top right corner and choose "Install app" or "Add to Home screen".');
      }
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert(`Copy this link:\n${appUrl}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md animate-in zoom-in-95 duration-200">
      <div className="relative w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-white dark:bg-slate-900 border border-amber-400/50 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute top-3.5 right-3.5 p-2 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-full"
          aria-label="Close"
        >
          <X size={18} />
        </button>

        <div className="text-center mb-5">
          <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <Smartphone size={28} />
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white font-serif">
            Install TASK-VAANI on Mobile
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Install as a fast, full-screen standalone mobile app on Android or iPhone
          </p>
        </div>

        {/* Installed Badge */}
        {isInstalled && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2 mb-4">
            <CheckCircle2 size={18} className="shrink-0" />
            <span>TASK-VAANI is already installed as an app on this device!</span>
          </div>
        )}

        {/* In-App Browser Warning (WhatsApp / Telegram / Instagram) */}
        {isInAppBrowser && !isInstalled && (
          <div className="p-3.5 rounded-2xl bg-orange-500/15 border border-orange-500/40 text-orange-800 dark:text-orange-300 text-xs mb-4 flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5 text-orange-600" />
            <div>
              <p className="font-bold">In-App Browser Detected</p>
              <p className="text-[11px] mt-0.5 leading-relaxed">
                WhatsApp/Telegram built-in browsers do not support direct app installation. Tap the top-right menu (<strong>⋮</strong>) and choose <strong>"Open in Chrome"</strong> or <strong>"Open in Safari"</strong>, then tap Install.
              </p>
            </div>
          </div>
        )}

        {/* 1-Click Direct Install Button */}
        {canDirectInstall && (
          <button
            onClick={handleInstallClick}
            className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-sm shadow-xl shadow-amber-500/25 flex items-center justify-center gap-2 mb-4 transition-all active:scale-95"
          >
            <Download size={18} /> Install App Now (1-Tap)
          </button>
        )}

        {/* Live App URL Box */}
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 mb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                App Link
              </p>
              <p className="text-xs font-mono font-bold text-slate-900 dark:text-white mt-0.5 truncate select-all">
                {appUrl}
              </p>
            </div>
            <button
              onClick={handleCopyUrl}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold shadow-sm shrink-0 flex items-center gap-1"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1.5">
            Open in <strong>Google Chrome</strong> (Android) or <strong>Safari</strong> (iPhone) for direct Home Screen app installation.
          </p>
        </div>

        {/* Quick Instructions for iOS & Android */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left text-xs">
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span> Android (Chrome):
            </p>
            <ol className="space-y-1 text-slate-600 dark:text-slate-400 text-[11px] list-decimal list-inside">
              <li>Open link in Google Chrome</li>
              <li>Tap <strong>"Install App"</strong> banner or menu (<strong>⋮</strong>)</li>
              <li>Tap <strong>"Install app"</strong> or <strong>"Add to Home screen"</strong></li>
            </ol>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-500"></span> iPhone (Safari):
            </p>
            <ol className="space-y-1 text-slate-600 dark:text-slate-400 text-[11px] list-decimal list-inside">
              <li>Open link in Apple Safari</li>
              <li>Tap Share button (<strong>⎋</strong> bottom)</li>
              <li>Scroll down & tap <strong>"Add to Home Screen"</strong></li>
            </ol>
          </div>
        </div>

        <div className="mt-5 text-center">
          <button
            onClick={onClose}
            className="px-6 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

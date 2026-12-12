import React, { useState, useMemo } from 'react';
import { Smartphone, X, RotateCw, Monitor } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

type DevicePreset = {
  id: 'compact' | 'iphone' | 'android';
  label: string;
  width: number;
};

const PRESETS: DevicePreset[] = [
  { id: 'compact', label: 'Small (360px)', width: 360 },
  { id: 'iphone', label: 'iPhone (390px)', width: 390 },
  { id: 'android', label: 'Android (412px)', width: 412 },
];

export const MobilePreviewModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const [selectedPreset, setSelectedPreset] = useState<DevicePreset>(PRESETS[1]);
  const [reloadKey, setReloadKey] = useState(0);

  const previewUrl = useMemo(() => {
    if (typeof window === 'undefined') return './?preview=mobile';
    const url = new URL(window.location.href);
    url.searchParams.set('preview', 'mobile');
    return url.toString();
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-between p-3 sm:p-4 animate-in fade-in duration-150">
      {/* Top Desktop Controls Bar */}
      <div className="w-full max-w-4xl flex flex-wrap items-center justify-between gap-3 bg-slate-900/95 border border-slate-700/80 rounded-2xl px-4 py-2.5 text-white shadow-xl">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center">
            <Smartphone size={17} />
          </div>
          <div>
            <p className="text-xs font-bold text-white">Mobile Screen Preview</p>
            <p className="text-[10px] text-slate-400">Live interactive phone view ({selectedPreset.width}px)</p>
          </div>
        </div>

        {/* Device Size Switcher */}
        <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setSelectedPreset(preset)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                selectedPreset.id === preset.id
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Refresh & Close Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            title="Reload Mobile Preview"
            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-all"
          >
            <RotateCw size={13} />
            <span>Reload</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-200 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-sm transition-all"
          >
            <Monitor size={14} />
            <span>Desktop View</span>
            <X size={14} className="ml-0.5 text-slate-500" />
          </button>
        </div>
      </div>

      {/* Centered Realistic Phone Bezel */}
      <div className="flex-1 flex items-center justify-center w-full py-2 min-h-0">
        <div
          style={{ width: `${selectedPreset.width + 20}px` }}
          className="h-full max-h-[820px] bg-slate-900 rounded-[40px] border-[4px] border-slate-700 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.85)] p-2.5 flex flex-col relative transition-all duration-200"
        >
          {/* Phone Top Speaker / Dynamic Notch */}
          <div className="flex items-center justify-center pb-2 pt-0.5 shrink-0">
            <div className="w-24 h-4 rounded-full bg-slate-950 border border-slate-800 flex items-center justify-center gap-2">
              <span className="w-8 h-1 rounded-full bg-slate-700"></span>
              <span className="w-1.5 h-1.5 rounded-full bg-slate-700"></span>
            </div>
          </div>

          {/* Live App Mobile Viewport */}
          <div className="flex-1 w-full rounded-[28px] overflow-hidden bg-white dark:bg-slate-950 border border-slate-800 min-h-0">
            <iframe
              key={`${selectedPreset.id}-${reloadKey}`}
              src={previewUrl}
              title="TASK-VAANI Mobile Preview"
              className="w-full h-full border-0"
            />
          </div>

          {/* Bottom Home Indicator */}
          <div className="flex items-center justify-center pt-2 shrink-0">
            <span className="w-28 h-1 rounded-full bg-slate-600"></span>
          </div>
        </div>
      </div>
    </div>
  );
};

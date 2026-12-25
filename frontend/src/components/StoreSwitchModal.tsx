import React from 'react';
import { AlertTriangle, Store, X } from 'lucide-react';
import { Button } from './ui/Primitives';
import { useLanguage } from '../hooks/useLanguage';

interface StoreSwitchModalProps {
  open: boolean;
  currentStoreName: string;
  targetStoreName: string;
  existingItemCount: number;
  busy?: boolean;
  onKeepCurrent: () => void;
  onClearAndSwitch: () => void;
  onCancel: () => void;
}

export function StoreSwitchModal({
  open,
  currentStoreName,
  targetStoreName,
  existingItemCount,
  busy = false,
  onKeepCurrent,
  onClearAndSwitch,
  onCancel,
}: StoreSwitchModalProps) {
  const { t, isHindi } = useLanguage();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">{t('customer:stores.conflictTitle')}</h3>
              <p className="text-[11px] font-semibold text-slate-500">
                {isHindi ? 'एकल-स्टोर कार्ट सुरक्षा' : 'Single-Store Cart Protection'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          {t('customer:stores.conflictMessage', {
            count: existingItemCount,
            currentStore: currentStoreName || (isHindi ? 'वर्तमान स्टोर' : 'your current store'),
            targetStore: targetStoreName,
          })}
        </p>

        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
            <Store className="w-3.5 h-3.5 text-blue-600" />
            {currentStoreName}
          </span>
          <span className="text-slate-400 font-bold">→</span>
          <span className="inline-flex items-center gap-1.5 font-bold text-blue-700">
            <Store className="w-3.5 h-3.5 text-blue-600" />
            {targetStoreName}
          </span>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <Button variant="danger" disabled={busy} onClick={onClearAndSwitch} className="w-full">
            {busy ? (isHindi ? 'बदला जा रहा है...' : 'Switching...') : t('customer:stores.clearAndSwitch')}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={onKeepCurrent}>
              {t('customer:stores.keepCurrent')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={onCancel}>
              {t('common:actions.cancel')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

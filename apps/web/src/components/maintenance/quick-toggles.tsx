'use client';
import type { MaintenanceSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

/** Bakım ayarlarını okur (sahada ve ofiste ortak). */
export function useMaintenanceSettings() {
  return useQuery({ queryKey: ['maintenance-settings'], queryFn: () => api<MaintenanceSettings>('/settings/maintenance'), staleTime: 30_000 });
}

/**
 * "Konum zorunlu" ve "QR zorunlu" anahtarları. Teknisyenin telefonunda konum/QR sorunu olduğunda
 * ofis tek tıkla geçici kapatır, iş bitince tekrar açar. Her değişiklik işlem geçmişine yazılır.
 */
export function MaintenanceQuickToggles() {
  const t = useTranslations('maintenanceSettings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const cfg = useMaintenanceSettings();
  const [busy, setBusy] = useState<string | null>(null);
  if (!can('settings.manage') || !cfg.data) return null;

  const flip = async (key: 'locationRequired' | 'qrRequired') => {
    setBusy(key);
    try {
      const saved = await put<MaintenanceSettings>('/settings/maintenance', { ...cfg.data, [key]: !cfg.data![key] });
      qc.setQueryData(['maintenance-settings'], saved);
      toast.success(t(`${key}.${saved[key] ? 'on' : 'off'}`));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      {(['locationRequired', 'qrRequired'] as const).map((key) => {
        const on = cfg.data![key];
        return (
          <button
            key={key}
            type="button"
            role="switch"
            aria-checked={on}
            disabled={busy === key}
            onClick={() => void flip(key)}
            title={t(`${key}.hint`)}
            className={cn(
              'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:opacity-60',
              on ? 'border-line bg-surface text-ink' : 'border-warning/50 bg-warning-soft text-warning',
            )}
          >
            {key === 'locationRequired' ? <MapPin className="size-4" aria-hidden /> : <QrCode className="size-4" aria-hidden />}
            {t(`${key}.label`)}
            <span className={cn('relative h-5 w-9 rounded-full transition-colors', on ? 'bg-brand' : 'bg-line')} aria-hidden>
              <span className={cn('absolute top-0.5 size-4 rounded-full bg-white shadow transition-[inset-inline-start]', on ? 'start-4.5' : 'start-0.5')} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

'use client';
import type { MaintenanceSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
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
 * ayar yetkisi olan kişi geçici kapatır, iş bitince tekrar açar. Her değişiklik işlem geçmişine yazılır.
 * 08.12 kararıyla listede kalır; saha taraması 19.12 (hata 18): tüm firmayı etkilediği için önce onay sorulur.
 */
export function MaintenanceQuickToggles() {
  const t = useTranslations('maintenanceSettings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const cfg = useMaintenanceSettings();
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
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
            onClick={() =>
              confirm({
                title: t(`${key}.${on ? 'confirmOffTitle' : 'confirmOnTitle'}`),
                description: t('companyWideHint'),
                confirmLabel: t(on ? 'confirmOff' : 'confirmOn'),
                danger: on,
                run: () => flip(key),
              })
            }
            title={t(`${key}.hint`)}
            className={cn(
              'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:opacity-60',
              on ? 'border-line bg-surface text-ink' : 'border-warning/50 bg-warning-soft text-warning',
            )}
          >
            {key === 'locationRequired' ? <MapPin className="size-4" aria-hidden /> : <QrCode className="size-4" aria-hidden />}
            {t(`${key}.label`)}
            <span className={cn('relative h-5 w-9 rounded-full transition-colors', on ? 'bg-brand' : 'bg-line')} aria-hidden>
              <span className={cn('absolute top-0.5 size-4 rounded-full bg-white shadow-sm transition-[inset-inline-start]', on ? 'start-4.5' : 'start-0.5')} />
            </span>
          </button>
        );
      })}
      {dialog}
    </div>
  );
}

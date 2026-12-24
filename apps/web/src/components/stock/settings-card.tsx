'use client';
import { Package } from 'lucide-react';
import type { StockSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

/** Firma ayarları: "Eksi stoğa izin ver". Saha kullanımı bu ayardan bağımsız her zaman yazılır. */
export function StockSettingsCard() {
  const t = useTranslations('stock.settings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const cfg = useQuery({ queryKey: ['stock-settings'], queryFn: () => api<StockSettings>('/settings/stock') });
  const editable = can('settings.manage') || can('stock.manage');
  const on = cfg.data?.allowNegative ?? false;

  const flip = async () => {
    setBusy(true);
    try {
      const saved = await put<StockSettings>('/settings/stock', { allowNegative: !on });
      qc.setQueryData(['stock-settings'], saved);
      toast.success(saved.allowNegative ? t('on') : t('off'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader icon={<Package />} title={t('title')} description={t('description')} />
      <div className="p-5">
        {cfg.isLoading ? (
          <Skeleton className="h-12" />
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            disabled={!editable || busy}
            onClick={() => void flip()}
            className="flex min-h-12 w-full items-center gap-4 rounded-lg border border-line px-4 py-2 text-start disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t('allowNegative')}</span>
              <span className="block text-[0.8125rem] text-muted">{t('allowNegativeHint')}</span>
            </span>
            <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-brand' : 'bg-line')} aria-hidden>
              <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[inset-inline-start]', on ? 'start-5.5' : 'start-0.5')} />
            </span>
          </button>
        )}
      </div>
    </Card>
  );
}

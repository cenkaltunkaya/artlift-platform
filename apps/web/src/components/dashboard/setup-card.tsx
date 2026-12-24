'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronRight, Circle, ListChecks } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';

/**
 * Denetim 24.12.2026 (urun-21): ilk kurulum adımları. Verilerin hangi sırayla girileceğini, neyin bitip neyin kaldığını
 * gösterir. Yalnız ayarları yöneten görür; "Bu kartı gizle" ile kalkar, Ayarlar'dan geri açılır.
 */
export type SetupStepKey = 'company' | 'workHours' | 'staff' | 'vehicles' | 'customers' | 'buildings' | 'elevators' | 'contracts' | 'materials' | 'openingBalances';
export interface SetupProgress {
  dismissed: boolean;
  complete: boolean;
  done: number;
  total: number;
  steps: { key: SetupStepKey; done: boolean; count?: number; total?: number; optional?: boolean }[];
}
const HREF: Record<SetupStepKey, string> = {
  company: '/settings#company',
  workHours: '/settings#work-hours',
  staff: '/users',
  vehicles: '/stock/depots',
  customers: '/customers',
  // Binalar cari kartından eklenir (ayrı bina listesi yok).
  buildings: '/customers',
  elevators: '/elevators',
  contracts: '/contracts/uncovered',
  materials: '/stock/materials',
  openingBalances: '/account/opening',
};
export const SETUP_KEY = ['setup', 'progress'];

export function SetupCard() {
  const t = useTranslations('dashboard.setup');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: SETUP_KEY, queryFn: () => api<SetupProgress>('/setup/progress') });
  const p = q.data;
  if (!p || p.dismissed) return null;
  return (
    <Card className="mb-4" data-testid="setup-card">
      <CardHeader
        icon={<ListChecks />}
        title={t('title')}
        description={p.complete ? t('allDone') : t('description')}
        actions={
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            data-testid="setup-hide"
            onClick={async () => {
              setBusy(true);
              try {
                qc.setQueryData(SETUP_KEY, await post<SetupProgress>('/setup/dismiss', {}));
                toast.success(t('hidden'));
              } catch (e) {
                toast.error(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('hide')}
          </Button>
        }
      />
      <div className="px-4 pt-3 sm:px-5">
        <div className="flex items-center gap-3 text-sm">
          <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}>
            <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} />
          </div>
          <span className="shrink-0 text-muted tabular-nums">{t('progress', { done: p.done, total: p.total })}</span>
        </div>
      </div>
      <ol className="mt-2 divide-y divide-line">
        {p.steps.map((s, i) => (
          <li key={s.key}>
            <Link href={HREF[s.key]} className="flex min-h-12 items-center gap-3 px-4 py-2.5 hover:bg-canvas/60 active:bg-canvas sm:px-5" data-testid={`setup-step-${s.key}`}>
              {s.done ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <Circle className="size-5 shrink-0 text-muted" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm font-medium break-words', s.done && 'text-muted')}>
                  {i + 1}. {t(`step.${s.key}`)}
                  {s.optional && <span className="font-normal text-muted"> ({t('optional')})</span>}
                </span>
                <span className="block text-xs text-muted">
                  {s.done ? t('done') : t('todo')}
                  {s.count !== undefined && ` · ${s.total !== undefined ? t('ofTotal', { count: s.count, total: s.total }) : t('count', { count: s.count })}`}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Ayarlar sayfasında: gizlenen kartı geri açma düğmesi (kart gizli değilse görünmez). */
export function SetupReopen() {
  const t = useTranslations('dashboard.setup');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: SETUP_KEY, queryFn: () => api<SetupProgress>('/setup/progress') });
  if (!q.data?.dismissed) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      data-testid="setup-reopen"
      onClick={async () => {
        try {
          qc.setQueryData(SETUP_KEY, await post<SetupProgress>('/setup/reopen', {}));
          toast.success(t('reopened'));
        } catch (e) {
          toast.error(errorText(e));
        }
      }}
    >
      <ListChecks className="size-4" aria-hidden />
      {t('reopen')}
    </Button>
  );
}

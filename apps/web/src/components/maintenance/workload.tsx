'use client';
import { useQuery } from '@tanstack/react-query';
import { UsersRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FoldItem } from '@/components/ui/accordion';
import { Card, CardHeader, InitialsTile, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';

const FOLD_KEY = 'artlift.maintenance.workload';

export type WorkloadRow = {
  technician: { id: string; firstName: string; lastName: string } | null;
  total: number;
  done: number;
  inProgress: number;
  overdue: number;
  unplanned: number;
  today: number;
};

/**
 * Bakım planlama: ayın teknisyen yükü. Her satır bir teknisyen: biten/toplam çubuğu, geciken, bugün, günü
 * verilmemiş. Satıra dokununca liste o kişiye süzülür (tekrar dokununca kalkar). Telefonda kapanabilir.
 */
export function WorkloadCard({ period, region, active, onPick }: { period: string; region: string; active: string; onPick: (id: string) => void }) {
  const t = useTranslations('maintenance.workload');
  // Açık/kapalı tercihi hatırlanır (telefonda kapatan, her girişte kapalı görsün).
  const [open, setOpen] = useState(true);
  useEffect(() => {
    // Telefonda ve tablette varsayılan kapalı (liste ilk ekranda görünsün; ekran-tablet-03); kişi açarsa hatırlanır.
    const saved = localStorage.getItem(FOLD_KEY);
    if (saved === '0' || (saved === null && window.matchMedia('(max-width: 1279px)').matches)) setOpen(false);
  }, []);
  const toggle = () => {
    localStorage.setItem(FOLD_KEY, open ? '0' : '1');
    setOpen(!open);
  };
  const q = useQuery({
    queryKey: ['maintenance', 'workload', period, region],
    queryFn: () => api<{ items: WorkloadRow[] }>(`/maintenance/workload?period=${period}${region ? `&region=${encodeURIComponent(region)}` : ''}`),
  });
  const items = q.data?.items ?? [];
  if (q.isSuccess && items.length === 0) return null;
  const people = items.filter((r) => r.technician).length;
  const late = items.reduce((a, r) => a + r.overdue, 0);
  return (
    <FoldItem open={open} onToggle={toggle}>
      <Card data-testid="workload" className="overflow-hidden">
        <CardHeader
          icon={<UsersRound />}
          title={t('title')}
          description={open ? t('hint') : t('summary', { people, late })}
        />
        {open && (
          <div className="grid overflow-hidden sm:grid-cols-2 xl:grid-cols-3 [&>*]:shadow-[0_0_0_0.5px_var(--color-line)]">
            {q.isLoading
              ? Array.from({ length: 3 }, (_, i) => (
                  <div key={i} className="bg-surface p-4">
                    <Skeleton className="h-12" />
                  </div>
                ))
              : items.map((r) => {
                  const id = r.technician?.id ?? 'none';
                  const name = r.technician ? fullName(r.technician) : t('nobody');
                  const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
                  const selected = active === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onPick(selected ? '' : id)}
                      className={cn(
                        'flex items-center gap-3 bg-surface px-4 py-3 text-start transition-colors hover:bg-canvas focus-visible:relative focus-visible:outline-2 focus-visible:outline-brand',
                        selected && 'bg-brand-soft/60 shadow-[inset_3px_0_0_var(--color-brand)] hover:bg-brand-soft/70',
                      )}
                    >
                      {r.technician ? (
                        <InitialsTile name={name} />
                      ) : (
                        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning ring-1 ring-warning/15">
                          <UsersRound className="size-4" />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">{name}</span>
                          <span className="shrink-0 text-xs text-muted tabular-nums">{t('done', { done: r.done, total: r.total })}</span>
                        </span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-canvas ring-1 ring-line ring-inset" aria-hidden>
                          <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${pct}%` }} />
                        </span>
                        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                          {r.overdue > 0 && <span className="font-medium text-danger">{t('overdue', { count: r.overdue })}</span>}
                          {r.today > 0 && <span className="font-medium text-brand">{t('today', { count: r.today })}</span>}
                          {r.unplanned > 0 && <span className="text-warning">{t('unplanned', { count: r.unplanned })}</span>}
                          {r.overdue + r.today + r.unplanned === 0 && r.done < r.total && <span className="text-muted">{t('onTrack')}</span>}
                          {r.done === r.total && <span className="text-success">{t('allDone')}</span>}
                        </span>
                      </span>
                    </button>
                  );
                })}
          </div>
        )}
      </Card>
    </FoldItem>
  );
}

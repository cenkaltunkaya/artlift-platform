'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigation, Play, QrCode, Search, Wrench, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { useParamInUrl } from '@/lib/url-filters';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useMaintenanceSettings } from '@/components/maintenance/quick-toggles';
import { MaintenanceStatusBadge, PlannedChip } from '@/components/maintenance/status';
import { directionsUrl } from '@/components/registry/location-picker';
import { ListBar } from '@/components/ui/list-bar';
import { Button, LinkButton } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { type MaintenanceRow, elevatorLabel, maintenanceBlocked } from '@/lib/maintenance';
import { WaitingToSend } from '@/components/offline-hint';
import { usePendingActions } from '@/lib/field-actions';
import { usePendingOps } from '@/lib/pending-ops';
import { UseAppNotice } from '@/components/app-download';
import { useSearchInUrl } from '@/lib/url-filters';

type Mine = { period: string; items: MaintenanceRow[]; active: MaintenanceRow | null };
type Tab = 'todo' | 'done' | 'all';

export default function FieldPage() {
  const t = useTranslations('field');
  const qc = useQueryClient();
  const d = useDate();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  // Seçili sekme adreste tutulur: bakıma girip geri dönünce aynı sekme açılır (ekran-telefon-03).
  const [tab, setTab] = useState<Tab>(() => {
    const v = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
    return v === 'done' || v === 'all' ? v : 'todo';
  });
  useParamInUrl('tab', tab, 'todo');
  const [region, setRegion] = useState('');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const cfg = useMaintenanceSettings().data;
  const mine = useQuery({
    queryKey: ['maintenance', 'mine', region, query],
    queryFn: () => {
      const p = new URLSearchParams();
      if (region) p.set('region', region);
      if (query) p.set('q', query);
      return api<Mine>(`/maintenance/mine?${p}`);
    },
  });
  // Çekimsizken başlatılan / tamamlanan bakımlar telefondaki kayıtla gösterilir (sunucu listesi henüz eski).
  const pending = usePendingOps();
  const starts = usePendingActions().filter((o) => o.kind === 'maintenanceStart');
  const waiting = new Set(pending.filter((o) => o.kind === 'maintenance').map((o) => o.id));
  const started = new Set(starts.map((o) => o.refId));
  const items = (mine.data?.items ?? []).map((m): MaintenanceRow => (waiting.has(m.id) ? { ...m, status: 'COMPLETED' } : started.has(m.id) && m.status === 'PLANNED' ? { ...m, status: 'IN_PROGRESS' } : m));
  const todo = items.filter((m) => m.status !== 'COMPLETED');
  const done = items.filter((m) => m.status === 'COMPLETED');
  const shown = tab === 'todo' ? todo : tab === 'done' ? done : items;
  const regions = [...new Set(items.map((m) => m.elevator.building.region).filter((r): r is string => !!r))].sort((a, b) => a.localeCompare(b, 'tr'));
  const localActive = starts.find((o) => o.refId && !waiting.has(o.refId))?.local as MaintenanceRow | undefined;
  const serverActive = mine.data?.active;
  const active = serverActive && !waiting.has(serverActive.id) ? serverActive : (localActive ?? null);

  return (
    <div className="flex flex-col gap-4 pb-24">
      {dialog}
      <PageHeader icon={<Wrench />} title={t('title')} description={mine.data ? t('description', { period: mine.data.period }) : undefined} />
      <UseAppNotice />

      {active && (
        <Card className="flex flex-col gap-3 border-brand/40 p-4">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <Wrench className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-brand">{t('active.title')}</p>
              <p className="truncate font-semibold">
                {elevatorLabel(active.elevator)}
              </p>
              <p className="text-note text-muted">{t('active.started', { time: d.dateTime(active.startedAt) })}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                confirm({
                  title: t('active.cancel'),
                  description: t('active.cancelConfirm'),
                  confirmLabel: t('active.cancel'),
                  danger: true,
                  run: async () => {
                    try {
                      await post(`/maintenance/${active.id}/cancel`);
                      void qc.invalidateQueries({ queryKey: ['maintenance'] });
                    } catch (e) {
                      toast.error(errorText(e));
                    }
                  },
                })
              }
            >
              <X className="size-4" aria-hidden />
              {t('active.cancel')}
            </Button>
            <LinkButton href={`/field/${active.id}`} className="w-full">
              <Play className="size-4" aria-hidden />
              {t('active.continue')}
            </LinkButton>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="text-2xl font-semibold tabular-nums">{todo.length}</p>
          <p className="text-sm text-muted">{t('count.todo')}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xl font-semibold text-success tabular-nums">{done.length}</p>
          <p className="text-sm text-muted">{t('count.done')}</p>
        </Card>
      </div>

      <Card>
        <ListBar className="flex flex-col gap-3 border-b border-line p-3">
          <div className="flex gap-1 rounded-lg bg-canvas p-1" role="tablist">
            {(['todo', 'done', 'all'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn('h-9 flex-1 rounded-md text-sm font-medium', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}
              >
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-10 ps-9" />
            </div>
            {regions.length > 1 && (
              <Select aria-label={t('region')} value={region} onChange={(e) => setRegion(e.target.value)} className="h-10 w-auto! max-w-40 text-sm">
                <option value="">{t('allRegions')}</option>
                {regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </ListBar>
        {mine.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<Wrench className="size-8" />} title={tab === 'todo' ? t('emptyTodo') : t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((m) => {
              const b = m.elevator.building;
              const blocked = maintenanceBlocked(m, cfg);
              return (
                <li key={m.id} className="flex items-center gap-3 px-4 py-3">
                  <Link href={m.status === 'PLANNED' ? `/elevators/${m.elevator.id}` : `/field/${m.id}`} className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {elevatorLabel(m.elevator)}
                    </span>
                    <span className="block truncate text-note text-muted">{[b.region, b.address].filter(Boolean).join(' · ') || b.customer.name}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      {blocked && <Badge tone="danger">{t('redLabelBadge')}</Badge>}
                      <MaintenanceStatusBadge status={m.status} />
                      <PlannedChip m={m} />
                      {m.completedAt && <span className="text-xs text-muted">{d.dateTime(m.completedAt)}</span>}
                      {waiting.has(m.id) && <WaitingToSend />}
                    </span>
                  </Link>
                  {m.status === 'PLANNED' && !blocked && cfg?.qrRequired === false && (
                    <LinkButton href={`/field/scan?code=${encodeURIComponent(m.elevator.code)}&manual=1`} size="sm">{t('start')}</LinkButton>
                  )}
                  {b.latitude !== null && b.longitude !== null && m.status !== 'COMPLETED' && (
                    <a
                      href={directionsUrl(b.latitude, b.longitude)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('directions')}
                      className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-line text-brand"
                    >
                      <Navigation className="size-5" aria-hidden />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div>
          <LinkButton href="/field/scan" size="lg" className="w-full">
            <QrCode className="size-5" aria-hidden />
            {t('scanButton')}
          </LinkButton>
        </div>
      </div>
    </div>
  );
}

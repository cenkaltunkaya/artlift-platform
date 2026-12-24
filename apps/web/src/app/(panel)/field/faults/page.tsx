'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Hand, Navigation, Play, QrCode, TriangleAlert } from 'lucide-react';
import { FaultIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useParamInUrl } from '@/lib/url-filters';
import { toast } from 'sonner';
import { FaultFlags, FaultStatusBadge } from '@/components/faults/badges';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button, LinkButton } from '@/components/ui/button';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { EnablePushBanner } from '@/components/messages/push-card';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { UseAppNotice } from '@/components/app-download';
import { NeedsInternet, PendingActionList } from '@/components/offline-hint';
import { useOffline } from '@/lib/offline';

type Mine = { pool: FaultRow[]; mine: FaultRow[]; done: FaultRow[]; active: FaultRow | null };
type Tab = 'mine' | 'pool' | 'done';

function FaultItem({ f, action }: { f: FaultRow; action?: React.ReactNode }) {
  const d = useDate();
  const t = useTranslations('fieldFaults');
  const b = f.elevator.building;
  return (
    <li className={cn('flex flex-col gap-2 px-4 py-3', f.trapped && 'bg-danger-soft')}>
      <Link href={`/field/faults/${f.id}`} className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{elevatorLabel(f.elevator)}</span>
          <FaultStatusBadge status={f.status} />
          <FaultFlags f={f} />
        </span>
        <span className="mt-0.5 block text-sm">{f.description || t('noDescription')}</span>
        <span className="block truncate text-[0.8125rem] text-muted">
          {[f.number, b.region, b.address].filter(Boolean).join(' · ')} · {d.relative(f.createdAt)}
        </span>
      </Link>
      <div className="flex flex-wrap gap-2">
        {action}
        {b.latitude !== null && b.longitude !== null && (
          <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.8125rem] font-medium text-brand">
            <Navigation className="size-4" aria-hidden />
            {t('directions')}
          </a>
        )}
      </div>
    </li>
  );
}

/** Teknisyen ekranı: havuzdaki arızalar, bana atananlar, sahada açma. */
export default function FieldFaultsPage() {
  const t = useTranslations('fieldFaults');
  const to = useTranslations('offline');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const initialTab = useSearchParams().get('tab');
  const [tab, setTab] = useState<Tab>(initialTab === 'pool' || initialTab === 'done' ? initialTab : 'mine');
  // Seçili sekme adreste tutulur: havuzdaki arızaya bakıp geri dönünce yine Havuz açılır (ekran-telefon-03).
  useParamInUrl('tab', tab, 'mine');
  const [busy, setBusy] = useState<string | null>(null);
  const offline = useOffline();
  const q = useQuery({ queryKey: ['faults', 'mine'], queryFn: () => api<Mine>('/faults/mine'), refetchInterval: 30_000 });
  const data = q.data;
  const list = data ? (tab === 'mine' ? data.mine : tab === 'pool' ? data.pool : data.done) : [];

  const claim = async (id: string) => {
    setBusy(id);
    try {
      await post(`/faults/${id}/claim`);
      toast.success(t('claimed'));
      setTab('mine');
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-24">
      <PageHeader icon={<FaultIcon />} title={t('title')} description={t('description')} />
      <EnablePushBanner />
      <UseAppNotice />
      <PendingActionList kinds={['faultCreate']} note={to('faultWaiting')} />
      {data?.active && (
        <Card className="flex flex-col gap-3 border-brand/40 p-4">
          <p className="text-sm font-medium text-brand">{t('active')}</p>
          <p className="font-semibold">{elevatorLabel(data.active.elevator)}</p>
          <LinkButton href={`/field/faults/${data.active.id}`} className="w-full">
            <Play className="size-4" aria-hidden />
            {t('continue')}
          </LinkButton>
        </Card>
      )}
      {!!data?.pool.some((f) => f.trapped) && (
        <button type="button" onClick={() => setTab('pool')} className="flex items-center gap-2 rounded-lg bg-danger px-4 py-3 text-start font-semibold text-white">
          <TriangleAlert className="size-5 shrink-0" aria-hidden />
          {t('trappedInPool')}
        </button>
      )}
      <Card>
        <div className="flex gap-1 border-b border-line p-3" role="tablist">
          {(['mine', 'pool', 'done'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-9 flex-1 rounded-md text-sm font-medium', tab === k ? 'bg-brand-soft text-brand-strong' : 'text-muted')}>
              {t(`tab.${k}`)}
              {data && <span className="ms-1 tabular-nums">({k === 'mine' ? data.mine.length : k === 'pool' ? data.pool.length : data.done.length})</span>}
            </button>
          ))}
        </div>
        {q.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : list.length === 0 ? (
          <EmptyState icon={<TriangleAlert className="size-8" />} title={t(`empty.${tab}`)} />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((f) => (
              <FaultItem
                key={f.id}
                f={f}
                action={
                  f.status === 'OPEN' ? (
                    <>
                      <Button size="sm" loading={busy === f.id} disabled={offline} onClick={() => void claim(f.id)}>
                        <Hand className="size-4" aria-hidden />
                        {t('claim')}
                      </Button>
                      <NeedsInternet className="w-full" />
                    </>
                  ) : f.status === 'ASSIGNED' ? (
                    <LinkButton href={`/field/scan?mode=fault&fault=${f.id}`} size="sm">
                      <QrCode className="size-4" aria-hidden />
                      {t('arrive')}
                    </LinkButton>
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </Card>
      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div>
          <LinkButton href="/field/scan?mode=fault" className="h-12 w-full text-base">
            <QrCode className="size-5" aria-hidden />
            {t('openWithQr')}
          </LinkButton>
        </div>
      </div>
    </div>
  );
}

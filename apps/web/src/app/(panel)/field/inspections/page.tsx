'use client';
import { useQuery } from '@tanstack/react-query';
import { ClipboardPen, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue } from 'react';
import { ColorName, LabelStatusBadge } from '@/components/inspections/badges';
import { RecordSyncBanner } from '@/components/inspections/field';
import { AppointmentList, RecordsList, SearchBox } from '@/components/inspections/lists';
import { LinkButton } from '@/components/ui/button';
import { Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { OverviewPage } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { useSearchInUrl } from '@/lib/url-filters';

/**
 * Teknisyenin denetim ekranı (telefon): randevularım, onay bekleyen kayıtlarım ve "Denetim sonucu gir".
 * Sunucu yalnızca bakım teknisyeni olduğu veya randevuya atandığı asansörleri döner.
 */
export default function FieldInspectionsPage() {
  const t = useTranslations('inspections.field');
  const day = useDay();
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const elevators = useQuery({
    queryKey: ['inspections', 'overview', 'mine', query],
    queryFn: () => api<OverviewPage>(`/inspections/overview?limit=200${query ? `&q=${encodeURIComponent(query)}` : ''}`),
  });
  const rows = elevators.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<ShieldCheck />} title={t('title')} description={t('description')} />
      <RecordSyncBanner />
      <Card>
        <CardHeader title={t('appointments')} />
        <AppointmentList status="active" manage={false} />
      </Card>
      <Card>
        <CardHeader title={t('pending')} description={t('pendingHint')} />
        <RecordsList pendingOnly compact limit={20} />
      </Card>
      <Card>
        <CardHeader title={t('elevators')} description={t('elevatorsHint')} />
        <div className="border-b border-line p-3">
          <SearchBox value={q} onChange={setQ} label={t('search')} />
        </div>
        {elevators.isLoading ? (
          <Skeleton className="m-4 h-20" />
        ) : rows.length === 0 ? (
          <EmptyState icon={<ShieldCheck className="size-8" />} title={t('noElevators')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.elevator.id} className="flex flex-col gap-2 px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {r.building.name} – {r.elevator.name} <span className="font-mono text-xs text-muted">{r.elevator.code}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-muted">
                    <ColorName color={r.elevator.labelColor} className="text-sm text-ink" />
                    <LabelStatusBadge status={r.elevator.labelStatus} daysLeft={r.elevator.daysLeft} color={r.elevator.labelColor} fixDaysLeft={r.elevator.fixDaysLeft} />
                    {r.elevator.labelValidUntil && <span>{day(r.elevator.labelValidUntil)}</span>}
                    {r.pendingApproval > 0 && <span className="font-medium text-warning">{t('hasPending')}</span>}
                  </span>
                </span>
                <LinkButton href={`/field/inspections/new?elevator=${r.elevator.id}`} size="lg" className="w-full sm:w-auto sm:self-start" aria-label={t('recordFor', { name: `${r.building.name} – ${r.elevator.name}` })}>
                  <ClipboardPen className="size-4" aria-hidden />
                  {t('record')}
                </LinkButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

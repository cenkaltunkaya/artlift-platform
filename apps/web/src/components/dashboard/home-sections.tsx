'use client';
import { LABEL_DUE, type LabelDue, type QuoteType } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BadgeCheck, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QuoteStatusBadge } from '@/components/quotes/badges';
import { TypeButtons } from '@/components/quotes/type-buttons';
import { FaultStatusBadge } from '@/components/faults/badges';
import { FaultIcon, MaintenanceIcon } from '@/components/icons';
import { QueryPending } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useHomeSummary } from '@/lib/home-summary';
import type { OverviewPage } from '@/lib/inspections';
import { useDay, useQuoteFormat, type QuoteListItem } from '@/lib/quotes';
import type { Page } from '@/lib/types';
import { HomeCard, HomeCells, HomeEmpty, HomeRow } from './home-card';

const ROWS = 4;

/** 1. sıra: Arızalar. Havuzda bekleyen varsa sayısı kırmızı. */
export function FaultsSection() {
  const t = useTranslations('dashboard.overview');
  const ts = useTranslations('faults.status');
  const d = useDate();
  const faults = useHomeSummary().box('faults');
  const c = faults.data?.counts;
  return (
    <HomeCard testId="home-faults" tone="fault" icon={<FaultIcon />} title={t('faults.title')} href="/faults" linkLabel={t('all')}>
      {!faults.data || !c ? (
        <QueryPending queries={[faults]}>
          <Skeleton className="m-3.5 h-32" />
        </QueryPending>
      ) : (
        <>
          <HomeCells
            label={t('faults.title')}
            cells={(['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const).map((k) => ({ key: k, value: c[k], label: ts(k), href: `/faults?status=${k}`, hot: k === 'OPEN' && c[k] > 0 }))}
          />
          {faults.data.items.length === 0 ? (
            <HomeEmpty>{t('faults.empty')}</HomeEmpty>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {faults.data.items.map((f) => (
                <li key={f.id} className="flex">
                  <HomeRow
                    href={`/faults/${f.id}`}
                    title={`${f.elevator.building.name} – ${f.elevator.name}`}
                    sub={
                      <>
                        {f.trapped && <span className="font-medium text-danger">{t('faults.trapped')} · </span>}
                        <span className="font-mono">{f.number}</span> · {d.relative(f.createdAt)}
                      </>
                    }
                    end={<FaultStatusBadge status={f.status} />}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </HomeCard>
  );
}

/** 2. sıra: Bakımlar. Bu ayın ilerlemesi ve üç düğme; liste kendi sayfasında. */
export function MaintenanceSection() {
  const t = useTranslations('dashboard.overview');
  const maintenance = useHomeSummary().box('maintenance');
  const c = maintenance.data?.counts;
  const total = c ? c.PLANNED + c.IN_PROGRESS + c.COMPLETED : 0;
  const part = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return (
    <HomeCard testId="home-maintenance" tone="maintenance" icon={<MaintenanceIcon />} title={t('month.title')} href="/maintenance" linkLabel={t('all')}>
      {!maintenance.data || !c ? (
        <QueryPending queries={[maintenance]}>
          <Skeleton className="m-3.5 h-20" />
        </QueryPending>
      ) : (
        <>
          <div className="px-3.5 pt-3 pb-0.5">
            <p className="flex items-baseline justify-between gap-2 text-sm">
              <span className="text-muted">{t('month.progress', { done: c.COMPLETED, total })}</span>
              <span className="font-semibold tabular-nums">%{total ? Math.round((c.COMPLETED / total) * 100) : 0}</span>
            </p>
            <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-canvas ring-1 ring-line ring-inset" aria-hidden>
              <span className="bg-success" style={{ inlineSize: part(c.COMPLETED) }} />
              <span className="bg-warning" style={{ inlineSize: part(c.IN_PROGRESS) }} />
            </div>
          </div>
          <HomeCells
            label={t('month.title')}
            cells={[
              { key: 'PLANNED', value: c.PLANNED, label: t('month.PLANNED'), href: '/maintenance?status=PLANNED' },
              { key: 'IN_PROGRESS', value: c.IN_PROGRESS, label: t('month.IN_PROGRESS'), href: '/maintenance?status=IN_PROGRESS' },
              { key: 'OVERDUE', value: maintenance.data.overdue, label: t('month.OVERDUE'), href: '/maintenance?when=OVERDUE', hot: maintenance.data.overdue > 0 },
            ]}
          />
        </>
      )}
    </HomeCard>
  );
}

/** 3. sıra: Teklif takip. Tür düğmesine dokununca kartın içindeki liste süzülür; bitişi en yakın üstte. */
export function QuotesSection() {
  const t = useTranslations('dashboard.overview');
  const tt = useTranslations('quotes.type');
  const f = useQuoteFormat();
  const [type, setType] = useState<QuoteType | ''>('');
  const q = useQuery({
    queryKey: ['quotes', 'home', type],
    queryFn: () => api<Page<QuoteListItem>>(`/quotes?view=open&limit=${ROWS}${type ? `&type=${type}` : ''}`),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const rows = q.data?.items ?? [];
  // Teklif takip "Beklemede" (hazırlanan) ve "Gönderildi" diye ikiye ayrılır; listenin başındakinin sekmesi açılır.
  const all = new URLSearchParams(rows[0] && rows[0].status !== 'DRAFT' ? { tab: 'sent' } : {});
  if (type) all.set('type', type);
  const left = (r: QuoteListItem) => (r.status === 'DRAFT' || r.daysLeft === null ? '' : r.daysLeft < 0 ? t('quotes.passed') : t('quotes.daysLeft', { days: r.daysLeft }));
  return (
    <HomeCard testId="home-quotes" tone="quote" icon={<FileText />} title={t('quotes.title')} href={`/quotes/tracking${all.size ? `?${all}` : ''}`} linkLabel={t('all')}>
      <div className="p-2.5">
        <TypeButtons value={type} onChange={setType} fill />
      </div>
      {!q.data ? (
        <QueryPending queries={[q]}>
          <Skeleton className="m-3.5 mt-0 h-32" />
        </QueryPending>
      ) : rows.length === 0 ? (
        <HomeEmpty>{type ? t('quotes.emptyType', { type: tt(type) }) : t('quotes.empty')}</HomeEmpty>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex">
              <HomeRow
                href={`/quotes/${r.id}`}
                title={r.customer.name}
                sub={
                  <>
                    {tt(r.type)} · {f.money(r.grandTotal, r.currency)}
                    {left(r) && <span className={cn('font-medium', (r.daysLeft ?? 99) < 0 ? 'text-danger' : (r.daysLeft ?? 99) <= 7 && 'text-warning')}> · {left(r)}</span>}
                  </>
                }
                end={<QuoteStatusBadge status={r.status} />}
              />
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

/** 4. sıra: Etiket takibi. Denetim süresi geçen, 10 gün içinde dolan ve bu ay dolan asansörler; açılışta 10 gün. */
export function LabelsSection({ href }: { href: string }) {
  const t = useTranslations('dashboard.overview');
  const day = useDay();
  const [due, setDue] = useState<LabelDue>('soon');
  const q = useQuery({
    queryKey: ['inspections', 'home', due],
    queryFn: () => api<OverviewPage>(`/inspections/overview?due=${due}&limit=${ROWS}`),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const rows = q.data?.items ?? [];
  const all = href !== '/inspections' ? href : { overdue: '/inspections?labelStatus=EXPIRED', soon: '/inspections?show=dueSoon', month: '/inspections?show=dueMonth' }[due];
  const counts = q.data?.dueCounts;
  return (
    <HomeCard testId="home-labels" tone="label" icon={<BadgeCheck />} title={t('labels.title')} href={all} linkLabel={t('all')}>
      <HomeCells
        label={t('labels.title')}
        cells={LABEL_DUE.map((k) => ({ key: k, value: counts ? counts[k] : '…', label: t(`labels.${k}`), onClick: () => setDue(k), pressed: due === k, hot: k === 'overdue' && !!counts?.overdue }))}
      />
      {!q.data ? (
        <QueryPending queries={[q]}>
          <Skeleton className="m-3.5 mt-0 h-32" />
        </QueryPending>
      ) : rows.length === 0 ? (
        <HomeEmpty>{t(`labels.empty_${due}`)}</HomeEmpty>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => {
            const n = r.elevator.daysLeft;
            return (
              <li key={r.elevator.id} className="flex">
                <HomeRow
                  href={`/elevators/${r.elevator.id}`}
                  title={`${r.building.name} – ${r.elevator.name}`}
                  sub={`${r.customer.name} · ${day(r.elevator.labelValidUntil)}`}
                  end={
                    n !== null && (
                      <span className={cn('shrink-0 text-sm font-semibold tabular-nums', n < 0 ? 'text-danger' : n <= 10 ? 'text-warning' : 'text-muted')}>
                        {n < 0 ? t('labels.passed', { days: -n }) : n === 0 ? t('labels.today') : t('labels.daysLeft', { days: n })}
                      </span>
                    )
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

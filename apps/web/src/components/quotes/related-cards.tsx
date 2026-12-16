'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FileSignature, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { QuoteStatusBadge } from '@/components/quotes/badges';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import { useDay, useQuoteFormat, type ContractDetail, type ContractPage, type QuoteListItem } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Page } from '@/lib/types';

/** Cari/asansör sayfasındaki teklifler bölümü (eski revizyonlar hariç). */
export function QuotesCard({ customerId, elevatorId, newHref }: { customerId?: string; elevatorId?: string; newHref?: string }) {
  const t = useTranslations('quotes.related');
  const tt = useTranslations('quotes.type');
  const can = useCan();
  const f = useQuoteFormat();
  const d = useDate();
  const p = new URLSearchParams({ limit: '20' });
  if (customerId) p.set('customerId', customerId);
  if (elevatorId) p.set('elevatorId', elevatorId);
  const q = useQuery({ queryKey: ['quotes', 'related', customerId, elevatorId], queryFn: () => api<Page<QuoteListItem>>(`/quotes?${p}`) });
  return (
    <Card>
      <CardHeader
        icon={<FileSignature />}
        title={t('title')}
        actions={
          newHref &&
          can('quote.create') && (
            <Link href={newHref}>
              <Button size="sm" variant="secondary">
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </Button>
            </Link>
          )
        }
      />
      {q.data?.items.length ? (
        <ul className="divide-y divide-line">
          {q.data.items.map((r) => (
            <li key={r.id}>
              <Link href={`/quotes/${r.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.title || tt(r.type)}</span>
                  <span className="block truncate text-xs text-muted">
                    <span className="font-mono">{r.displayNumber}</span> · {tt(r.type)} · {d.date(r.createdAt)}
                  </span>
                </span>
                <QuoteStatusBadge status={r.status} />
                <span className="hidden shrink-0 tabular-nums sm:block">{f.money(r.grandTotal, r.currency)}</span>
                <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-muted">{q.isLoading ? '…' : t('empty')}</p>
      )}
    </Card>
  );
}

/** Asansörün aktif sözleşmesi ve bugünkü aylık bakım ücreti (contract.read). */
export function ElevatorContractCard({ elevatorId, customerId, buildingId }: { elevatorId: string; customerId: string; buildingId: string }) {
  const t = useTranslations('contracts.elevator');
  const can = useCan();
  const f = useQuoteFormat();
  const day = useDay();
  const list = useQuery({ queryKey: ['contract-of', elevatorId], queryFn: () => api<ContractPage>(`/contracts?elevatorId=${elevatorId}&status=ACTIVE&limit=1`) });
  const active = list.data?.items[0];
  const detail = useQuery({ queryKey: ['contract', active?.id], queryFn: () => api<ContractDetail>(`/contracts/${active!.id}`), enabled: !!active });
  const row = detail.data?.elevators.find((e) => e.elevator.id === elevatorId && !e.removedOn);
  return (
    <Card className="h-fit p-5">
      <p className="flex items-center gap-2 text-sm font-medium">
        <FileSignature className="size-4 text-muted" aria-hidden />
        {t('title')}
      </p>
      {list.isLoading ? (
        <p className="mt-2 text-sm text-muted">…</p>
      ) : active ? (
        <>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{row?.currentPrice ? f.money(row.currentPrice, row.currency) : '—'}</p>
          <p className="text-[13px] text-muted">{t('perMonth')}</p>
          <Link href={`/contracts/${active.id}`} className="mt-2 inline-block text-sm font-medium text-brand hover:underline">
            {active.number}
          </Link>
          <p className="text-[13px] text-muted">{t('until', { date: day(active.endDate) })}</p>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm text-warning">{t('none')}</p>
          {can('quote.create') && (
            <Link href={`/quotes/new?type=MAINTENANCE&customer=${customerId}&building=${buildingId}&elevator=${elevatorId}`}>
              <Button variant="secondary" size="sm" className="mt-3">
                {t('quote')}
              </Button>
            </Link>
          )}
        </>
      )}
    </Card>
  );
}

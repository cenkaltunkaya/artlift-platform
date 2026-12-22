'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, History, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import type { Page } from '@/lib/types';
import { FaultFlags, FaultStatusBadge, RunStateBadge } from './badges';

/**
 * Asansör kartında arıza geçmişi; cari kartında (18.12 Cenk) carinin giderilmiş arızaları, hangi asansörde olduğu ve
 * asansörün son durumuyla.
 */
export function FaultHistoryCard({ elevatorId, customerId }: { elevatorId?: string; customerId?: string }) {
  const t = useTranslations('faults');
  const d = useDate();
  const url = customerId ? `/faults?tab=resolved&customerId=${customerId}&limit=20` : `/faults?tab=all&elevatorId=${elevatorId}&limit=20`;
  const q = useQuery({ queryKey: ['faults', 'history', customerId ?? elevatorId], queryFn: () => api<Page<FaultRow>>(url) });
  return (
    <Card>
      <CardHeader
        icon={<History />}
        title={customerId ? t('customerHistory') : t('history')}
        summary={q.data ? t(q.data.nextCursor ? 'historyCountMore' : 'historyCount', { count: q.data.items.length }) : undefined}
      />
      {q.data && q.data.items.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">{t(customerId ? 'customerHistoryEmpty' : 'historyEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {q.data?.items.map((f) => (
            <li key={f.id}>
              <Link href={`/faults/${f.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                <span className="w-28 shrink-0 font-mono text-sm">{f.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    {customerId ? <span className="text-sm font-medium">{f.elevator.building.name} – {f.elevator.name}</span> : <FaultStatusBadge status={f.status} />}
                    {customerId && f.runState && <RunStateBadge state={f.runState} />}
                    <span className="truncate text-sm">{f.description}</span>
                  </span>
                  <span className="block text-[13px] text-muted">{d.dateTime(customerId ? (f.resolvedAt ?? f.createdAt) : f.createdAt)}</span>
                </span>
                <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Ar-Ge tur 7: cari kartında AÇIK arızalar (kapanmışların üstünde). Telefonda arayan müşteriye "açık işiniz var mı"
 * sorusunun cevabı: durum, asansör, açılış zamanı, mahsur/acil işareti; satır arızaya gider.
 */
export function CustomerOpenFaultsCard({ customerId }: { customerId: string }) {
  const t = useTranslations('faults');
  const d = useDate();
  const q = useQuery({
    queryKey: ['faults', 'customer-open', customerId],
    queryFn: () => api<Page<FaultRow>>(`/faults?tab=open&customerId=${customerId}&limit=20`),
  });
  return (
    <Card data-testid="customer-open-faults">
      <CardHeader
        icon={<Siren />}
        title={t('customerOpen')}
        summary={q.data ? t(q.data.nextCursor ? 'historyCountMore' : 'historyCount', { count: q.data.items.length }) : undefined}
      />
      {q.data && q.data.items.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">{t('customerOpenEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {q.data?.items.map((f) => (
            <li key={f.id}>
              <Link href={`/faults/${f.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                <span className="w-28 shrink-0 font-mono text-sm">{f.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <FaultStatusBadge status={f.status} />
                    <FaultFlags f={{ trapped: f.trapped, urgent: f.urgent, outOfHours: false, status: f.status }} />
                    <span className="text-sm font-medium">{f.elevator.building.name} – {f.elevator.name}</span>
                  </span>
                  <span className="block truncate text-[13px] text-muted">
                    {t('openedAt', { time: d.dateTime(f.createdAt) })}
                    {f.description ? ` · ${f.description}` : ''}
                  </span>
                </span>
                <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

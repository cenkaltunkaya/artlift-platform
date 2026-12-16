'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import type { Page } from '@/lib/types';
import { FaultStatusBadge } from './badges';

/** Asansör kartında arıza geçmişi. */
export function FaultHistoryCard({ elevatorId }: { elevatorId: string }) {
  const t = useTranslations('faults');
  const d = useDate();
  const q = useQuery({ queryKey: ['faults', 'history', elevatorId], queryFn: () => api<Page<FaultRow>>(`/faults?tab=all&elevatorId=${elevatorId}&limit=20`) });
  return (
    <Card>
      <CardHeader icon={<History />} title={t('history')} />
      {q.data && q.data.items.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">{t('historyEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {q.data?.items.map((f) => (
            <li key={f.id}>
              <Link href={`/faults/${f.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                <span className="w-28 shrink-0 font-mono text-sm">{f.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <FaultStatusBadge status={f.status} />
                    <span className="truncate text-sm">{f.description}</span>
                  </span>
                  <span className="block text-[13px] text-muted">{d.dateTime(f.createdAt)}</span>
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

'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import type { MaintenanceRow } from '@/lib/maintenance';
import type { Page } from '@/lib/types';
import { MaintenanceFlags, MaintenanceStatusBadge } from './status';

/** Asansör kartında bakım geçmişi (en yeni ay üstte). */
export function MaintenanceHistoryCard({ elevatorId }: { elevatorId: string }) {
  const t = useTranslations('maintenance');
  const d = useDate();
  const q = useQuery({ queryKey: ['maintenance', 'history', elevatorId], queryFn: () => api<Page<MaintenanceRow>>(`/maintenance?elevatorId=${elevatorId}&limit=24&includeSkipped=true`) });
  return (
    <Card>
      <CardHeader icon={<History />} title={t('history')} />
      {q.data && q.data.items.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">{t('historyEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {q.data?.items.map((m) => (
            <li key={m.id}>
              <Link href={`/maintenance/${m.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                <span className="w-20 shrink-0 font-mono text-sm tabular-nums">{m.period}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <MaintenanceStatusBadge status={m.status} skipped={!!m.skippedAt} />
                    <MaintenanceFlags m={m} />
                  </span>
                  {m.skippedAt && <span className="mt-0.5 block text-[13px] break-words text-muted">{m.skipReason}</span>}
                  {m.completedAt && (
                    <span className="mt-0.5 block text-[13px] text-muted">
                      {d.dateTime(m.completedAt)}
                      {m.performedBy ? ` · ${fullName(m.performedBy)}` : ''}
                    </span>
                  )}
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

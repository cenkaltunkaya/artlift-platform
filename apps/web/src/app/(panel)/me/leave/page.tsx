'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus, Hourglass } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { BackLink } from '@/components/registry/back-link';
import { LeaveStatusBadge, useLeaveDays } from '@/components/staff/parts';
import { LinkButton } from '@/components/ui/button';
import { Card, CardHeader, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import type { MyLeave } from '@/lib/staff';

/** İzinlerim: kalan gün, bekleyen talepler, geçmiş. */import { PendingActionList } from '@/components/offline-hint';

export default function MyLeavePage() {
  const t = useTranslations('hr.leave');
  const ld = useLeaveDays();
  const tm = useTranslations('hr.me');
  const tt = useTranslations('staff.leaveType');
  const day = useDay();
  const q = useQuery({ queryKey: ['leave', 'mine'], queryFn: () => api<MyLeave>('/me/leave') });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<CalendarDays />} title={t('mineTitle')} />
      <div className="grid grid-cols-2 gap-3">
        <StatTile
          icon={<CalendarDays />}
          label={t('balance')}
          value={q.data ? <span data-testid="leave-balance">{ld(q.data.balance)}</span> : '–'}
          tone={q.data?.balance.startsWith('-') ? 'danger' : 'brand'}
          alert
        />
        <StatTile
          icon={<Hourglass />}
          label={t('pendingDays')}
          value={q.data ? ld(q.data.pendingDays) : '–'}
          tone="warning"
        />
      </div>
      <LinkButton href="/me/leave/new" className="h-14 w-full text-base">
        <CalendarPlus className="size-5" aria-hidden />
        {t('request')}
      </LinkButton>
      <Card>
        <CardHeader title={t('requests')} />
        <PendingActionList kinds={['leave']} className="p-4 pb-0" />
        {q.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : !q.data?.requests.length ? (
          <EmptyState icon={<CalendarDays />} title={t('emptyMine')} />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.requests.map((l) => (
              <li key={l.id}>
                <Link href={`/leave/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {day(l.startDate)} – {day(l.endDate)}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {tt(l.type)} · {t('daysCount', { days: ld(l.days) })} ·{' '}
                      <span className="font-mono">{l.number}</span>
                    </span>
                  </span>
                  <LeaveStatusBadge status={l.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

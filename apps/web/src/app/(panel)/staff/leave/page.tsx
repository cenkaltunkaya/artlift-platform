'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CalendarDays } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { MonthPicker } from '@/components/staff/parts';
import { Checkbox } from '@/components/ui/field';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { todayIso } from '@/lib/quotes';
import { thisMonth, type LeaveCalendar } from '@/lib/staff';
import { ExportButton } from '@/components/reports/parts';

/** İzin listesi (ay): her gün kim izinli, nöbetçi kim. Takvim/Gantt yok; telefonda okunur düz liste. */
export default function LeaveListPage() {
  const t = useTranslations('hr.leaveList');
  const tt = useTranslations('staff.leaveType');
  const f = useFormatter();
  const [month, setMonth] = useState(thisMonth);
  const [onlyLeave, setOnlyLeave] = useState(true);
  const q = useQuery({
    queryKey: ['leave', 'calendar', month],
    queryFn: () => api<LeaveCalendar>(`/leave/calendar?month=${month}`),
  });
  const today = todayIso();
  const days = (q.data?.days ?? []).filter((d) => !onlyLeave || d.onLeave.length > 0);
  const label = (d: string) =>
    f.dateTime(new Date(`${d}T12:00:00Z`), {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<CalendarDays />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <MonthPicker month={month} onChange={setMonth} max={null} />
            <ExportButton reportKey="leaves" query={`month=${month}&limit=500`} />
          </>
        }
      />
      <Card>
        <div className="border-b border-line p-3">
          <Checkbox
            label={t('onlyLeave')}
            checked={onlyLeave}
            onChange={(e) => setOnlyLeave(e.target.checked)}
          />
        </div>
        {!q.data ? (
          <Skeleton className="m-4 h-40" />
        ) : !days.length ? (
          <p className="px-4 py-8 text-center text-sm text-muted">{t('empty')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {days.map((d) => (
              <li
                key={d.date}
                className={cn(
                  'flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4',
                  d.date === today && 'bg-brand-soft/40',
                )}
              >
                <span className="w-32 shrink-0 text-sm font-medium capitalize">{label(d.date)}</span>
                <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {d.onLeave.length ? (
                    d.onLeave.map((l) => (
                      <Link
                        key={l.leaveId}
                        href={`/leave/${l.leaveId}`}
                        className={cn(
                          'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[0.8125rem] ring-1 ring-inset',
                          l.status === 'APPROVED'
                            ? 'bg-success-soft text-success ring-success/20'
                            : 'bg-warning-soft text-warning ring-warning/25',
                        )}
                      >
                        {l.user ? fullName(l.user) : ''} · {tt(l.type)}
                        {l.half ? ` (${t('half')})` : ''}
                        {l.status === 'REQUESTED' ? ` · ${t('requested')}` : ''}
                      </Link>
                    ))
                  ) : (
                    <span className="text-[0.8125rem] text-muted">—</span>
                  )}
                </span>
                {d.onCall && (
                  <span
                    className={cn(
                      'flex items-center gap-1 text-[0.8125rem]',
                      d.onLeave.some((l) => l.user?.id === d.onCall?.id && l.status === 'APPROVED')
                        ? 'font-medium text-danger'
                        : 'text-muted',
                    )}
                  >
                    <CalendarClock className="size-3.5" aria-hidden />
                    {t('onCall', { name: fullName(d.onCall) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

'use client';
import type { AttendanceBoardState } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Clock, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { QueryPending } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { HomeCard, HomeEmpty } from './home-card';

type Board = {
  date: string;
  items: { user: { id: string; firstName: string; lastName: string }; phone: string | null; state: AttendanceBoardState; startedAt: string | null; endedAt: string | null; late: boolean }[];
};

/** Bugünün mesai durumu. Dakikada bir tazelenir: açık duran ana sayfada da mesaisini başlatan yeşile döner. */
export function useAttendanceBoard() {
  const can = useCan();
  return useQuery({ queryKey: ['dashboard', 'attendance'], queryFn: () => api<Board>('/attendance/board'), enabled: can('attendance.read'), staleTime: 30_000, refetchInterval: 60_000 });
}

/** Cenk'in tarifi: yeşil = şu an mesaide, kırmızı = başlatmadı; gri = bugün beklenmiyor ya da günü bitirdi. */
const DOT: Record<AttendanceBoardState, string> = { WORKING: 'bg-success', NOT_STARTED: 'bg-danger', DONE: 'bg-muted', LEAVE: 'bg-muted', OFF: 'bg-muted' };

const FOLD_KEY = 'artlift.attendanceFolded';

/** Başlığa dokununca kapanır, yeniden dokununca açılır (Cenk 26.12.2026); seçim bu cihazda hatırlanır. */
function useFold() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(FOLD_KEY) === '1') setOpen(false);
    } catch {
      /* gizli sekmede saklama kapalı olabilir */
    }
  }, []);
  const toggle = () => {
    try {
      localStorage.setItem(FOLD_KEY, open ? '1' : '0');
    } catch {
      /* hatırlanmaz, yine de kapanır */
    }
    setOpen(!open);
  };
  return { open, toggle };
}

/** Mesai takip (26.12.2026, Cenk): personelin adı, solunda renkli nokta, sağında mesaiyi başlattığı saat. */
export function AttendanceSection() {
  const t = useTranslations('dashboard.overview.attendance');
  const d = useDate();
  const can = useCan();
  const q = useAttendanceBoard();
  const fold = useFold();
  const items = q.data?.items;
  return (
    <HomeCard
      testId="home-attendance"
      fold={fold}
      tone="neutral"
      icon={<Clock />}
      title={t('title')}
      note={items?.length ? t('working', { count: items.filter((i) => i.state === 'WORKING').length, total: items.length }) : undefined}
      href="/staff/timesheets"
      linkLabel={t('all')}
    >
      {!items ? (
        <QueryPending queries={[q]}>
          <Skeleton className="m-3.5 h-32" />
        </QueryPending>
      ) : !items.length ? (
        <HomeEmpty>{t('empty')}</HomeEmpty>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((i) => {
            const name = `${i.user.firstName} ${i.user.lastName}`;
            const body = (
              <>
                <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', DOT[i.state])} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                <span className={cn('shrink-0 text-sm tabular-nums', i.state === 'NOT_STARTED' ? 'text-danger' : i.state === 'WORKING' ? 'font-semibold' : 'text-muted')}>
                  {i.startedAt && <span className="sr-only">{t(`state.${i.state}`)} </span>}
                  {i.startedAt ? [d.time(i.startedAt), i.endedAt && d.time(i.endedAt)].filter(Boolean).join(' – ') : t(`state.${i.state}`)}
                </span>
              </>
            );
            const row = 'flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3.5 py-2';
            return (
              <li key={i.user.id} data-state={i.state} className="flex items-center">
                {can('staff.read') ? (
                  <Link href={`/staff/${i.user.id}`} className={cn(row, 'hover:bg-canvas')}>
                    {body}
                  </Link>
                ) : (
                  <div className={row}>{body}</div>
                )}
                {i.late && i.phone && (
                  <a href={`tel:${i.phone.replace(/[^\d+]/g, '')}`} aria-label={t('call', { name })} title={t('call', { name })} className="me-1 flex size-11 shrink-0 items-center justify-center rounded-lg text-brand hover:bg-canvas">
                    <Phone className="size-4.5" aria-hidden />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

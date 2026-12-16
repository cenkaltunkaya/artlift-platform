'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { LeaveActions, LeaveWarnings } from '@/components/staff/leave';
import { InfoRow, LeaveStatusBadge } from '@/components/staff/parts';
import { Card, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { LeaveRequest } from '@/lib/staff';

/** İzin talebi (talep eden ve onaylayan aynı adresi açar; bildirim bağlantısı buraya gelir). */
export default function LeaveDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('hr.leave');
  const tt = useTranslations('staff.leaveType');
  const ts = useTranslations('hr.excuseSubtype');
  const can = useCan();
  const day = useDay();
  const d = useDate();
  const q = useQuery({
    queryKey: ['leave', id],
    queryFn: () => api<LeaveRequest>(`/leave/${id}`),
    retry: false,
  });
  const back = can('leave.read') || can('leave.approve') ? '/staff/leave' : '/me/leave';
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const l = q.data;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={back}>{can('leave.read') ? t('listTitle') : t('mineTitle')}</BackLink>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4">
          <HeaderIcon>
            <CalendarDays />
          </HeaderIcon>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {tt(l.type)}
            {l.subtype ? ` · ${ts.has(l.subtype) ? ts(l.subtype) : l.subtype}` : ''}
          </h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono">{l.number}</span>
            {l.user && <span>{fullName(l.user)}</span>}
            <LeaveStatusBadge status={l.status} />
          </p>
        </div>
      </div>
      <Card className="divide-y divide-line px-4">
        <InfoRow label={t('dates')}>
          {day(l.startDate)}
          {l.startHalf ? ` (${t('halfShort')})` : ''} – {day(l.endDate)}
          {l.endHalf ? ` (${t('halfShort')})` : ''}
        </InfoRow>
        <InfoRow label={t('days')}>{l.days}</InfoRow>
        {l.note && <InfoRow label={t('note')}>{l.note}</InfoRow>}
        {l.requestedBy && l.requestedBy.id !== l.user?.id && (
          <InfoRow label={t('requestedBy')}>{fullName(l.requestedBy)}</InfoRow>
        )}
        <InfoRow label={t('createdAt')}>{d.dateTime(l.createdAt)}</InfoRow>
        {l.decidedBy && (
          <InfoRow label={t('decidedBy')}>
            {fullName(l.decidedBy)} · {d.dateTime(l.decidedAt)}
          </InfoRow>
        )}
        {l.decisionNote && <InfoRow label={t('decisionNote')}>{l.decisionNote}</InfoRow>}
        {l.onCallDecision !== 'NONE' && (
          <InfoRow label={t('onCallTitle')}>{t(`onCallDecision.${l.onCallDecision}`)}</InfoRow>
        )}
        {l.cancelledAt && (
          <InfoRow
            label={t('cancelledAt')}
          >{`${d.dateTime(l.cancelledAt)}${l.cancelReason ? ` · ${l.cancelReason}` : ''}`}</InfoRow>
        )}
      </Card>
      {l.evaluation && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <span className="text-muted">{t('balanceNow')}</span>
            <span className="text-end tabular-nums">{l.evaluation.balance}</span>
            {l.type === 'ANNUAL' && (
              <>
                <span className="text-muted">{t('remainingAfter')}</span>
                <span
                  className={`text-end font-semibold tabular-nums ${l.evaluation.remainingAfter.startsWith('-') ? 'text-danger' : ''}`}
                >
                  {l.evaluation.remainingAfter}
                </span>
              </>
            )}
          </div>
          <LeaveWarnings ev={l.evaluation} />
        </Card>
      )}
      <LeaveActions key={l.version} leave={l} onChanged={() => void q.refetch()} />
    </div>
  );
}

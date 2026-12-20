'use client';
import { useQuery } from '@tanstack/react-query';
import { HandCoins } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { AdvanceActions } from '@/components/staff/advance';
import { AdvanceStatusBadge, InfoRow, useMonthLabel } from '@/components/staff/parts';
import { Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Advance } from '@/lib/staff';

/** Avans kaydı: tutar, taksit planı, ödeme ve kalan borç. */
export default function AdvanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('hr.advance');
  const can = useCan();
  const f = useQuoteFormat();
  const day = useDay();
  const d = useDate();
  const month = useMonthLabel();
  const q = useQuery({
    queryKey: ['advances', id],
    queryFn: () => api<Advance>(`/advances/${id}`),
    retry: false,
  });
  const office = can('advance.manage');
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const a = q.data as Advance & DeletedFields;
  const deleted = Boolean(a.deletedAt);
  const list = office ? '/staff/advances' : '/me/advances';
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={office ? '/staff/advances' : '/me/advances'}>
          {office ? t('listTitle') : t('mineTitle')}
        </BackLink>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4">
          <HeaderIcon>
            <HandCoins />
          </HeaderIcon>
          <h1 className="text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
            {f.money(a.amount)}
          </h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono">{a.number}</span>
            {a.user && <span>{fullName(a.user)}</span>}
            <AdvanceStatusBadge status={a.status} />
          </p>
        </div>
      </div>
      <DeletedBanner record={a} path={`/advances/${a.id}`} canRestore={office} />
      <Card className="divide-y divide-line px-4">
        <InfoRow label={t('reason')}>{a.reason}</InfoRow>
        <InfoRow label={t('installments')}>
          {a.installments === 1 ? t('once') : t('months', { n: a.installments })}
        </InfoRow>
        <InfoRow label={t('createdAt')}>{d.dateTime(a.createdAt)}</InfoRow>
        {a.decidedBy && (
          <InfoRow label={t('decidedBy')}>
            {fullName(a.decidedBy)} · {d.dateTime(a.decidedAt)}
          </InfoRow>
        )}
        {a.decisionNote && <InfoRow label={t('decisionNote')}>{a.decisionNote}</InfoRow>}
        {a.paidOn && (
          <InfoRow label={t('paidOn')}>
            {day(a.paidOn)}
            {a.paidFromAccount ? ` · ${a.paidFromAccount.name}` : ''}
          </InfoRow>
        )}
        {a.outstanding !== null && <InfoRow label={t('outstandingLabel')}>{f.money(a.outstanding)}</InfoRow>}
      </Card>
      {a.plan.length > 0 && (
        <Card>
          <CardHeader title={t('plan')} />
          <ul className="divide-y divide-line">
            {a.plan.map((p) => (
              <li key={p.month} className="flex justify-between px-4 py-2 text-sm">
                <span className="capitalize">{month(p.month)}</span>
                <span className="tabular-nums">{f.money(p.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!deleted && <AdvanceActions advance={a} onChanged={() => void q.refetch()} />}
      {/* "Sil": bekleyen, iptal veya reddedilmiş talep (onaylanan/ödenen avans silinmez). */}
      {!deleted && ['REQUESTED', 'CANCELLED', 'REJECTED'].includes(a.status) && (
        <div className="flex justify-end">
          <DeleteButton path={`/advances/${a.id}`} listHref={list} />
        </div>
      )}
    </div>
  );
}

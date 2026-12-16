'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Clock, HandCoins, Inbox, ReceiptText } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { useCategoryText } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import type { Approvals } from '@/lib/staff';

function Row({
  href,
  icon,
  title,
  text,
  end,
}: {
  href: string;
  icon: ReactNode;
  title: ReactNode;
  text: ReactNode;
  end?: ReactNode;
}) {
  return (
    <li>
      <Link href={href} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-canvas">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-5"
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block truncate text-[13px] text-muted">{text}</span>
        </span>
        {end}
        <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}

/**
 * Onay bekleyenler: izin, avans, harcama ve tahmini çıkış saatleri tek listede (telefonda okunur).
 * Kişinin yetkisi olmayan tür sunucudan hiç gelmez.
 */
export default function ApprovalsPage() {
  const t = useTranslations('hr.approvals');
  const tt = useTranslations('staff.leaveType');
  const tp = useTranslations('staff.paymentSource');
  const cat = useCategoryText();
  const day = useDay();
  const f = useQuoteFormat();
  const fmt = useFormatter();
  const errorText = useErrorText();
  const q = useQuery({
    queryKey: ['approvals'],
    queryFn: () => api<Approvals>('/staff/approvals'),
    refetchInterval: 60_000,
  });
  const d = q.data;
  const total = d ? d.leaves.length + d.advances.length + d.expenses.length + d.estimatedCheckOuts.length : 0;
  const approveEstimate = async (id: string) => {
    try {
      await post(`/attendance/events/${id}/approve`);
      toast.success(t('estimateApproved'));
      void q.refetch();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Inbox />} title={t('title')} description={t('description')} />
      {!d ? (
        <Skeleton className="h-64" />
      ) : total === 0 ? (
        <Card>
          <EmptyState icon={<Inbox />} title={t('empty')} />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {d.leaves.map((l) => (
              <Row
                key={l.id}
                href={`/leave/${l.id}`}
                icon={<CalendarDays />}
                title={`${l.user ? fullName(l.user) : ''} · ${tt(l.type)}`}
                text={`${day(l.startDate)} – ${day(l.endDate)} · ${t('days', { days: l.days })} · ${l.number}`}
                end={<Badge tone="warning">{t('kind.leave')}</Badge>}
              />
            ))}
            {d.advances.map((a) => (
              <Row
                key={a.id}
                href={`/advances/${a.id}`}
                icon={<HandCoins />}
                title={`${a.user ? fullName(a.user) : ''} · ${f.money(a.amount)}`}
                text={`${a.number} · ${a.status === 'APPROVED' ? t('awaitingPayment') : t('awaitingDecision')}`}
                end={<Badge tone="brand">{t('kind.advance')}</Badge>}
              />
            ))}
            {d.expenses.map((e) => (
              <Row
                key={e.id}
                href={`/expenses/${e.id}`}
                icon={<ReceiptText />}
                title={`${e.user ? fullName(e.user) : ''} · ${f.money(e.amount)}`}
                text={`${cat(e.category)} · ${tp(e.paymentSource)} · ${day(e.spentOn)} · ${e.number}`}
                end={<Badge tone="success">{t('kind.expense')}</Badge>}
              />
            ))}
          </ul>
          {d.estimatedCheckOuts.length > 0 && (
            <>
              <h2 className="border-y border-line bg-canvas px-4 py-2 text-sm font-semibold">
                {t('estimatedTitle')}
              </h2>
              <ul className="divide-y divide-line">
                {d.estimatedCheckOuts.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <Clock className="size-5 shrink-0 text-warning" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{e.user ? fullName(e.user) : ''}</span>
                      <span className="block text-[13px] text-muted">
                        {t('estimatedText', {
                          date: day(e.workDate),
                          time: fmt.dateTime(new Date(e.at), {
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Europe/Istanbul',
                          }),
                        })}
                      </span>
                    </span>
                    <Button size="sm" onClick={() => approveEstimate(e.id)}>
                      {t('approveEstimate')}
                    </Button>
                    {e.user && (
                      <Link
                        href={`/staff/${e.user.id}?tab=timesheet`}
                        className="text-sm text-brand hover:underline"
                      >
                        {t('correct')}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
      <p className="text-xs text-muted">{t('correctionNote')}</p>
    </div>
  );
}

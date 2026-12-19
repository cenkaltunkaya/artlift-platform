'use client';
import { BadgeCheck, CalendarDays, FileText, ChevronRight, Clock, CloudOff, HandCoins, Inbox, Package, ReceiptText, UserCheck, UserX } from 'lucide-react';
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
import { useApprovalInbox } from '@/lib/approval-inbox';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';

function Row({
  href,
  icon,
  title,
  text,
  end,
  tone,
}: {
  href: string;
  icon: ReactNode;
  title: ReactNode;
  text: ReactNode;
  end?: ReactNode;
  tone?: 'brand' | 'danger' | 'warning';
}) {
  return (
    <li>
      <Link href={href} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-canvas">
        <span
          aria-hidden
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg [&>svg]:size-5',
            tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-brand-soft text-brand',
          )}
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

type Kind = 'staff' | 'parts' | 'quotes' | 'portal' | 'inspections' | 'unprocessed' | 'deletion';
const KINDS: Kind[] = ['parts', 'quotes', 'staff', 'portal', 'inspections', 'unprocessed', 'deletion'];
const MORE: Record<Kind, string> = {
  staff: '/staff/approvals',
  parts: '/part-requests?tab=AWAITING_PRICE',
  quotes: '/quotes?view=not_started',
  portal: '/portal-users',
  inspections: '/inspections?tab=pending',
  unprocessed: '/field-unprocessed',
  deletion: '/account-deletion-requests',
};

/** Tür başlığı: ad, sayı ve (listede gösterilenden fazlası varsa) tümünü açan bağlantı. */
function Section({ kind, count, shown, children }: { kind: Kind; count: number; shown: number; children: ReactNode }) {
  const t = useTranslations('hr.approvals');
  return (
    <Card id={`onay-${kind}`} className="scroll-mt-24 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          {t(`group.${kind}`)}
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning tabular-nums">{count}</span>
        </h2>
        {kind !== 'staff' && (
          <Link href={MORE[kind]} className="text-sm font-medium text-brand hover:underline">
            {count > shown ? t('seeAllCount', { count }) : t('open')}
          </Link>
        )}
      </div>
      <ul className="divide-y divide-line">{children}</ul>
    </Card>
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
  const tg = useTranslations('fieldUnprocessed');
  const tq = useTranslations('quotes.type');
  const dt = useDate();
  const inbox = useApprovalInbox();
  const d = inbox.data.staff;
  const { counts, visible, total } = inbox;
  const kinds = KINDS.filter((k) => visible[k]);
  const approveEstimate = async (id: string) => {
    try {
      await post(`/attendance/events/${id}/approve`);
      toast.success(t('estimateApproved'));
      void inbox.refetchStaff();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Inbox />} title={t('title')} description={t('description')} />
      {/* Türlere göre sayılar: dokununca o bölüme iner. Yalnız kişinin görebildiği türler. */}
      {kinds.length > 1 && (
        <nav aria-label={t('summary')} className="-mt-2 flex flex-wrap gap-2">
          {kinds.map((k) => (
            <a
              key={k}
              href={counts[k] ? `#onay-${k}` : undefined}
              aria-disabled={!counts[k]}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium',
                counts[k] ? 'border-warning/30 bg-warning-soft text-ink hover:border-warning' : 'border-line bg-surface text-muted',
              )}
            >
              {t(`group.${k}`)}
              <span className={cn('font-semibold tabular-nums', counts[k] ? 'text-warning' : 'text-muted')}>{inbox.loading ? '…' : counts[k]}</span>
            </a>
          ))}
        </nav>
      )}
      {inbox.loading ? (
        <Skeleton className="h-64" />
      ) : total === 0 ? (
        <Card>
          <EmptyState icon={<Inbox />} title={t('empty')} />
        </Card>
      ) : (
        <>
          {counts.parts > 0 && inbox.data.parts && (
            <Section kind="parts" count={counts.parts} shown={inbox.data.parts.items.length}>
              {inbox.data.parts.items.map((r) => (
                <Row
                  key={r.id}
                  href={`/part-requests/${r.id}`}
                  icon={<Package />}
                  tone={r.fault.trapped || r.late ? 'danger' : 'warning'}
                  title={`${r.building.name} – ${r.elevator.name}`}
                  text={t('partsText', { fault: r.fault.number, name: fullName(r.requestedBy), lines: r.lineCount, wait: r.minutesWaiting < 60 ? t('waitMin', { n: r.minutesWaiting }) : r.minutesWaiting < 1440 ? t('waitHour', { n: Math.floor(r.minutesWaiting / 60) }) : t('waitDay', { n: Math.floor(r.minutesWaiting / 1440) }) })}
                  end={<Badge tone="danger">{t('kind.parts')}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.quotes > 0 && inbox.data.quotes && (
            <Section kind="quotes" count={counts.quotes} shown={inbox.data.quotes.items.length}>
              {inbox.data.quotes.items.map((q) => (
                <Row
                  key={q.id}
                  href={`/quotes/${q.id}`}
                  icon={<FileText />}
                  title={`${q.customer.name}${q.building ? ` – ${q.building.name}` : ''}`}
                  text={[q.displayNumber, tq(q.type), q.decidedAt ? t('quotesApproved', { date: dt.date(q.decidedAt) }) : null].filter(Boolean).join(' · ')}
                  end={<Badge tone="warning">{t(`quoteNext.${q.type}`)}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.staff > 0 && d && (
            <Section kind="staff" count={counts.staff} shown={counts.staff}>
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
          {d.estimatedCheckOuts.length > 0 && (
            <>
              <li className="border-y border-line bg-canvas px-4 py-2 text-sm font-semibold">
                {t('estimatedTitle')}
              </li>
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
            </>
          )}
            </Section>
          )}
          {counts.portal > 0 && inbox.data.portal && (
            <Section kind="portal" count={counts.portal} shown={Math.min(5, counts.portal)}>
              {inbox.data.portal.slice(0, 5).map((u) => (
                <Row
                  key={u.id}
                  href="/portal-users"
                  icon={<UserCheck />}
                  title={`${u.firstName} ${u.lastName} · ${u.roleAssignments[0]?.role.name ?? ''}`}
                  text={[u.roleAssignments[0]?.place, u.roleAssignments[0]?.customerName, dt.relative(u.createdAt)].filter(Boolean).join(' · ')}
                  end={<Badge tone="brand">{t('kind.portal')}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.inspections > 0 && inbox.data.inspections && (
            <Section kind="inspections" count={counts.inspections} shown={inbox.data.inspections.items.length}>
              {inbox.data.inspections.items.map((r) => (
                <Row
                  key={r.id}
                  href={`/inspections/${r.id}`}
                  icon={<BadgeCheck />}
                  title={`${r.building.name} – ${r.elevator.name}`}
                  text={[r.number, r.bodyName, r.inspectedOn ? day(r.inspectedOn) : null].filter(Boolean).join(' · ')}
                  end={<Badge tone="warning">{t('kind.inspection')}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.unprocessed > 0 && inbox.data.unprocessed && (
            <Section kind="unprocessed" count={counts.unprocessed} shown={inbox.data.unprocessed.items.length}>
              {inbox.data.unprocessed.items.map((r) => (
                <Row
                  key={r.id}
                  href={`/field-unprocessed/${r.id}`}
                  icon={<CloudOff />}
                  tone="danger"
                  title={`${r.user ? fullName(r.user) : ''} · ${tg(`action.${r.action}`)}`}
                  text={dt.relative(r.occurredAt)}
                  end={<Badge tone="danger">{t('kind.unprocessed')}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.deletion > 0 && inbox.data.deletion && (
            <Section kind="deletion" count={counts.deletion} shown={Math.min(5, counts.deletion)}>
              {inbox.data.deletion.slice(0, 5).map((r) => (
                <Row
                  key={r.id}
                  href="/account-deletion-requests"
                  icon={<UserX />}
                  title={r.user ? fullName(r.user) : ''}
                  text={dt.relative(r.createdAt)}
                  end={<Badge tone="neutral">{t('kind.deletion')}</Badge>}
                />
              ))}
            </Section>
          )}
        </>
      )}
      <p className="text-xs text-muted">{t('correctionNote')}</p>
    </div>
  );
}

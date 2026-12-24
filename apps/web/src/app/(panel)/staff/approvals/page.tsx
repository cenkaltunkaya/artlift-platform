'use client';
import { BadgeCheck, CalendarDays, FileText, ChevronRight, Clock, CloudOff, HandCoins, Inbox, Package, ReceiptText, UserCheck, UserX } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useCategoryText, useLeaveDays } from '@/components/staff/parts';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { fullName } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import { useApprovalInboxLists } from '@/lib/approval-inbox';
import { BulkBar, DecisionRow, RejectDialog, useDecisions, type DecisionItem } from '@/components/staff/approval-actions';
import { Checkbox } from '@/components/ui/field';
import { useCan, useMe } from '@/lib/session';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { LinkTile } from '@/components/ui/link-tile';
import { QrPermissionDecisionRow } from '@/components/field/qr-permission-row';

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
      {/* Telefonda durum etiketi adın altına iner, ad en çok iki satır (denetim 24.12.2026, ekran-telefon-09: uzun cari adı
          etiketin yanında dar sütunda kelime kelime kırılıyordu). Geniş ekranda etiket eskisi gibi satır sonunda. */}
      <Link href={href} className="grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-canvas sm:flex">
        <span
          aria-hidden
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg max-sm:row-span-2 [&>svg]:size-5',
            tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-brand-soft text-brand',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium max-sm:line-clamp-2">{title}</span>
          <span className="block truncate text-[13px] text-muted">{text}</span>
        </span>
        {end && <span className="flex shrink-0 items-center gap-2 max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-start">{end}</span>}
        <ChevronRight className="size-4 shrink-0 text-muted max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1 rtl:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}

type Kind = 'qr' | 'staff' | 'parts' | 'quotes' | 'portal' | 'inspections' | 'unprocessed' | 'deletion' | 'fieldCharges' | 'contractPrice';
// QR izni en üstte: teknisyen sahada bekliyor (Ar-Ge tur 6 kalanları).
const KINDS: Kind[] = ['qr', 'parts', 'fieldCharges', 'contractPrice', 'quotes', 'staff', 'portal', 'inspections', 'unprocessed', 'deletion'];
const MORE: Record<Kind, string> = {
  qr: '/staff/approvals',
  staff: '/staff/approvals',
  parts: '/part-requests?tab=AWAITING_PRICE',
  quotes: '/quotes?view=not_started',
  portal: '/portal-users',
  inspections: '/inspections?tab=pending',
  unprocessed: '/field-unprocessed',
  deletion: '/account-deletion-requests',
  fieldCharges: '/account/pending?tab=fieldCharges',
  contractPrice: '/contracts',
};

/** Tür başlığı: ad, sayı ve (listede gösterilenden fazlası varsa) tümünü açan bağlantı. */
function Section({ kind, count, shown, children, actions }: { kind: Kind; count: number; shown: number; children: ReactNode; actions?: ReactNode }) {
  const t = useTranslations('hr.approvals');
  return (
    <Card id={`onay-${kind}`} className="scroll-mt-24 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          {t(`group.${kind}`)}
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning tabular-nums">{count}</span>
        </h2>
        {actions}
        {kind !== 'staff' && kind !== 'qr' && (
          <Link href={MORE[kind]} className="tap-44 shrink-0 text-sm font-medium whitespace-nowrap text-brand hover:underline">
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
  const ld = useLeaveDays();
  const day = useDay();
  const f = useQuoteFormat();
  const fmt = useFormatter();
  const tg = useTranslations('fieldUnprocessed');
  const tn = useTranslations('nav');
  const tq = useTranslations('quotes.type');
  const dt = useDate();
  const can = useCan();
  const inbox = useApprovalInboxLists();
  const d = inbox.data.staff;
  const { counts, visible, total } = inbox;
  const kinds = KINDS.filter((k) => visible[k]);
  const me = useMe();
  const dec = useDecisions();
  // Seçilebilen satırlar: karar bekleyen ve kişinin kendisine ait olmayan (kendi talebi seçilemez; sunucu da atlar).
  const selectable: DecisionItem[] = d
    ? [
        ...d.leaves.filter((l) => l.user?.id !== me.user.id).map((l) => ({ kind: 'leave' as const, id: l.id })),
        ...d.advances.filter((a) => a.status === 'REQUESTED' && a.user?.id !== me.user.id).map((a) => ({ kind: 'advance' as const, id: a.id })),
        ...d.expenses.filter((e) => e.user?.id !== me.user.id).map((e) => ({ kind: 'expense' as const, id: e.id })),
        ...d.estimatedCheckOuts.filter((e) => e.user?.id !== me.user.id).map((e) => ({ kind: 'attendance' as const, id: e.id })),
      ].filter((i) => !dec.needsReview(i))
    : [];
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
          {counts.qr > 0 && inbox.data.qr && (
            <Section kind="qr" count={counts.qr} shown={inbox.data.qr.items.length}>
              {inbox.data.qr.items.map((r) => (
                <QrPermissionDecisionRow key={r.id} r={r} />
              ))}
            </Section>
          )}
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
                  end={<Badge>{t('kind.parts')}</Badge>}
                />
              ))}
            </Section>
          )}
          {counts.fieldCharges > 0 && inbox.data.fieldCharges && (
            <Section kind="fieldCharges" count={counts.fieldCharges} shown={Math.min(5, inbox.data.fieldCharges.rows.length)}>
              {inbox.data.fieldCharges.rows.slice(0, 5).map((r) => (
                <Row
                  key={r.id}
                  href="/account/pending?tab=fieldCharges"
                  icon={<ReceiptText />}
                  tone="warning"
                  title={`${r.customer.name}${r.building ? ` – ${r.building.name}` : ''}`}
                  text={t('fieldChargeRow', { count: r.lines.length, ref: r.refNumber })}
                />
              ))}
            </Section>
          )}
          {counts.contractPrice > 0 && inbox.data.contractPrice && (
            <Section kind="contractPrice" count={counts.contractPrice} shown={Math.min(5, inbox.data.contractPrice.items.length)}>
              {inbox.data.contractPrice.items.slice(0, 5).map((k) => (
                <Row
                  key={k.id}
                  href={`/contracts/${k.id}`}
                  icon={<FileText />}
                  tone="warning"
                  title={k.customer.name}
                  text={t('contractPriceRow', { number: k.number, date: k.renewedFrom ? day(k.renewedFrom) : '', amount: f.money(k.monthlyTotal) })}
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
            <Section
              kind="staff"
              count={counts.staff}
              shown={counts.staff}
              actions={
                selectable.length > 1 && (
                  <Checkbox
                    label={t('selectAll')}
                    checked={selectable.every((i) => dec.isSelected(i))}
                    onChange={(e) => dec.setAll(selectable, e.target.checked)}
                  />
                )
              }
            >
              {d.leaves.map((l) => (
                <DecisionRow
                  key={l.id}
                  item={{ kind: 'leave', id: l.id }}
                  d={dec}
                  own={l.user?.id === me.user.id}
                  label={`${l.user ? fullName(l.user) : ''} · ${tt(l.type)} · ${l.number}`}
                  href={`/leave/${l.id}`}
                  icon={<CalendarDays />}
                  title={
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="leave-approval-title">
                      <span>{`${l.user ? fullName(l.user) : ''} · ${tt(l.type)}`}</span>
                      {/* 24.12.2026 denetim (ekran-masaustu-para-13): onaylamadan önce görülmesi gereken uyarılar. */}
                      {l.onCall && <Badge tone="danger">{t('leaveOnCall')}</Badge>}
                      {(l.othersOnLeave?.length ?? 0) > 0 && <Badge tone="warning">{t('leaveOthers', { names: l.othersOnLeave!.join(', ') })}</Badge>}
                    </span>
                  }
                  text={`${day(l.startDate)} – ${day(l.endDate)} · ${t('days', { days: ld(l.days) })} · ${l.number}`}
                  end={<Badge>{t('kind.leave')}</Badge>}
                />
              ))}
              {d.advances.map((a) =>
                a.status === 'REQUESTED' ? (
                  <DecisionRow
                    key={a.id}
                    item={{ kind: 'advance', id: a.id }}
                    d={dec}
                    own={a.user?.id === me.user.id}
                    label={`${a.user ? fullName(a.user) : ''} · ${f.money(a.amount)} · ${a.number}`}
                    href={`/advances/${a.id}`}
                    icon={<HandCoins />}
                    title={`${a.user ? fullName(a.user) : ''} · ${f.money(a.amount)}`}
                    text={`${a.number} · ${t('awaitingDecision')}`}
                    end={<Badge>{t('kind.advance')}</Badge>}
                  />
                ) : (
                  // Onaylanmış, ödeme bekleyen avans: ödeme kasa seçimi ister, talep sayfasında yapılır.
                  <Row
                    key={a.id}
                    href={`/advances/${a.id}`}
                    icon={<HandCoins />}
                    title={`${a.user ? fullName(a.user) : ''} · ${f.money(a.amount)}`}
                    text={`${a.number} · ${t('awaitingPayment')}`}
                    end={<Badge>{t('kind.advance')}</Badge>}
                  />
                ),
              )}
              {d.expenses.map((e) => (
                <DecisionRow
                  key={e.id}
                  item={{ kind: 'expense', id: e.id }}
                  d={dec}
                  own={e.user?.id === me.user.id}
                  label={`${e.user ? fullName(e.user) : ''} · ${f.money(e.amount)} · ${e.number}`}
                  href={`/expenses/${e.id}`}
                  icon={<ReceiptText />}
                  title={`${e.user ? fullName(e.user) : ''} · ${f.money(e.amount)}`}
                  text={`${cat(e.category)} · ${tp(e.paymentSource)} · ${day(e.spentOn)} · ${e.number}`}
                  end={<Badge>{t('kind.expense')}</Badge>}
                />
              ))}
              {d.estimatedCheckOuts.length > 0 && (
                <>
                  <li className="border-y border-line bg-canvas px-4 py-2 text-sm font-semibold">{t('estimatedTitle')}</li>
                  {d.estimatedCheckOuts.map((e) => (
                    <DecisionRow
                      key={e.id}
                      item={{ kind: 'attendance', id: e.id }}
                      d={dec}
                      own={e.user?.id === me.user.id}
                      label={`${e.user ? fullName(e.user) : ''} · ${day(e.workDate)}`}
                      icon={<Clock />}
                      title={e.user ? fullName(e.user) : ''}
                      text={t('estimatedText', {
                        date: day(e.workDate),
                        time: fmt.dateTime(new Date(e.at), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }),
                      })}
                      extra={
                        e.user && (
                          <Link href={`/staff/${e.user.id}?tab=timesheet`} className="inline-flex h-11 items-center px-2 tap-44 text-sm font-medium text-brand hover:underline">
                            {t('correct')}
                          </Link>
                        )
                      }
                    />
                  ))}
                </>
              )}
            </Section>
          )}
          <BulkBar d={dec} items={selectable} />
          {counts.portal > 0 && inbox.data.portal && (
            <Section kind="portal" count={counts.portal} shown={Math.min(5, counts.portal)}>
              {inbox.data.portal.slice(0, 5).map((u) => (
                <Row
                  key={u.id}
                  href="/portal-users"
                  icon={<UserCheck />}
                  title={`${u.firstName} ${u.lastName} · ${u.roleAssignments[0]?.role.name ?? ''}`}
                  text={[u.roleAssignments[0]?.place, u.roleAssignments[0]?.customerName, dt.relative(u.createdAt)].filter(Boolean).join(' · ')}
                  end={<Badge>{t('kind.portal')}</Badge>}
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
                  end={<Badge>{t('kind.inspection')}</Badge>}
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
                  end={<Badge>{t('kind.unprocessed')}</Badge>}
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
                  end={<Badge>{t('kind.deletion')}</Badge>}
                />
              ))}
            </Section>
          )}
        </>
      )}
      {/* Menü sadeleştirme (19.12.2026): bu iki liste menüden Onaylar'a taşındı; bekleyen yokken de buradan açılır. */}
      {(can('field.unprocessed') || can('user.archive')) && (
        <section aria-labelledby="onay-lists" className="flex flex-col gap-3">
          <h2 id="onay-lists" className="text-base font-semibold">{t('allLists')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {can('field.unprocessed') && <LinkTile href="/field-unprocessed" icon={<CloudOff />} title={tn('fieldUnprocessed')} />}
            {can('user.archive') && <LinkTile href="/account-deletion-requests" icon={<UserX />} title={tn('accountDeletionRequests')} />}
          </div>
        </section>
      )}
      {/* Açıklama yalnız tahmini çıkış onaylayabilen kişide anlamlı (Ar-Ge 19.12.2026: teknisyende boş sayfada duruyordu). */}
      {can('attendance.manage') && <p className="text-xs text-muted">{t('correctionNote')}</p>}
      <RejectDialog d={dec} />
    </div>
  );
}

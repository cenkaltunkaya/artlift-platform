'use client';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, FileText, HardHat, Home, Siren, UserCheck, Wallet } from 'lucide-react';
import { BalanceText } from '@/components/account/parts';
import type { PortalAccountHome } from '@/lib/account';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AwaitingPartsBadge, FaultStatusBadge } from '@/components/faults/badges';
import { ElevatorTile } from '@/components/registry/elevator-tile';
import { ColorName, LabelStatusBadge } from '@/components/inspections/badges';
import { LinkButton } from '@/components/ui/button';
import { ElevatorWorkBadge } from '@/components/work-orders/badges';
import { Alert, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { PortalHome } from '@/lib/portal';
import type { PortalWorkOrder } from '@/lib/work-orders';
import { useCan, useMe } from '@/lib/session';

const RUN_TEXT = { WORKING: 'text-success', WAITING_PARTS: 'text-warning', NOT_WORKING: 'text-danger' } as const;

/** Müşteri portalı ana sayfası: bağlı binalar ve asansörlerin durumu. */
export default function PortalHomePage() {
  const t = useTranslations('portal');
  const me = useMe();
  const can = useCan();
  const d = useDate();
  const quotes = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => api<{ id: string; canDecide: boolean }[]>('/portal/quotes'), enabled: can('portal.quote') });
  const awaiting = quotes.data?.filter((x) => x.canDecide).length ?? 0;
  const works = useQuery({ queryKey: ['portal', 'work-orders'], queryFn: () => api<PortalWorkOrder[]>('/portal/work-orders'), enabled: can('portal.workorder') });
  const waitingTasks = works.data?.reduce((n, w) => n + (w.status === 'DELIVERED' ? 0 : w.pendingCustomerTasks.length), 0) ?? 0;
  const toAck = works.data?.filter((w) => w.canAcknowledge).length ?? 0;
  const account = useQuery({ queryKey: ['portal', 'account'], queryFn: () => api<PortalAccountHome>('/portal/account') });
  const ta = useTranslations('account.portal');
  const tr = useTranslations('faults.runState');
  const q = useQuery({ queryKey: ['portal', 'home'], queryFn: () => api<PortalHome>('/portal/home'), refetchInterval: 60_000 });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Home />} title={t('title', { name: me.user.firstName })} description={t('description')} />
      {account.data?.customers.map((c) => (
        <Card key={c.id} className="flex items-center gap-4 p-4">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <Wallet className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] text-muted">{ta('balanceOf', { name: c.name })}</span>
            <BalanceText value={c.balance} size="lg" />
          </span>
          {c.level === 'FULL' && can('portal.account') && (
            <LinkButton href="/portal/account" size="sm" variant="secondary">
              {c.canPay && Number(c.balance) > 0 ? ta('pay') : ta('details')}
            </LinkButton>
          )}
        </Card>
      ))}
      {!!q.data?.pendingApprovals && (
        <Alert tone="warning">
          <Link href="/portal/approvals" className="flex items-center gap-2 font-medium">
            <UserCheck className="size-4" aria-hidden />
            {t('pendingApprovals', { count: q.data.pendingApprovals })}
          </Link>
        </Alert>
      )}
      {awaiting > 0 && (
        <Alert tone="brand">
          <Link href="/portal/quotes" className="flex items-center gap-2 font-medium">
            <FileText className="size-4" aria-hidden />
            {t('quotesAwaiting', { count: awaiting })}
          </Link>
        </Alert>
      )}
      {(waitingTasks > 0 || toAck > 0) && (
        <Alert tone="warning">
          <Link href="/portal/work-orders" className="flex items-center gap-2 font-medium">
            <HardHat className="size-4" aria-hidden />
            {waitingTasks > 0 ? t('workTasksWaiting', { count: waitingTasks }) : t('workToAck', { count: toAck })}
          </Link>
        </Alert>
      )}
      {q.isLoading ? (
        <Skeleton className="h-64" />
      ) : !q.data?.buildings.length ? (
        <EmptyState icon={<Building2 className="size-8" />} title={t('noBuildings')} description={t('noBuildingsText')} />
      ) : (
        q.data.buildings.map((b) => (
          <section key={b.id} className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
                <Building2 className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="font-semibold">{b.name}</h2>
                <p className="truncate text-[13px] text-muted">{[b.address, b.district, b.city].filter(Boolean).join(', ') || b.customer.name}</p>
              </div>
            </div>
            <ul className="grid gap-3 md:grid-cols-2">
              {b.elevators.map((e) => (
                <li key={e.id} className="relative flex flex-col rounded-xl border border-line bg-surface transition-colors hover:border-brand/40">
                  <div className="flex items-start gap-3 p-4">
                    <ElevatorTile type={e.type} runState={e.runState} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/portal/elevators/${e.id}`} className="font-medium after:absolute after:inset-0 after:rounded-xl" aria-label={t('details', { name: e.name })}>
                        {e.name}
                      </Link>
                      <span className="ms-2 font-mono text-xs text-muted">{e.code}</span>
                      <p className={`mt-0.5 flex flex-wrap items-center gap-2 text-sm font-medium ${RUN_TEXT[e.runState]}`}>
                        {tr(e.runState)}
                        <ElevatorWorkBadge status={e.workStatus} />
                      </p>
                    </div>
                    <ChevronRight className="mt-1 size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </div>
                  <dl className="flex flex-col gap-1.5 border-t border-line px-4 py-3 text-[13px]">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">{t('card.maintenance')}</dt>
                      <dd className="text-end">{e.lastMaintenanceAt ? d.date(e.lastMaintenanceAt) : <span className="text-muted">{t('card.noMaintenance')}</span>}</dd>
                    </div>
                    {e.labelColor !== 'NONE' && (
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted">{t('card.label')}</dt>
                        <dd className="flex items-center gap-2">
                          <ColorName color={e.labelColor} />
                          {e.labelStatus && e.labelStatus !== 'NONE' && e.labelStatus !== 'VALID' && <LabelStatusBadge status={e.labelStatus} />}
                        </dd>
                      </div>
                    )}
                    {e.openFaults.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-3">
                        <dt className="inline-flex items-center gap-1 text-muted">
                          {f.trapped && <Siren className="size-3.5 text-danger" aria-hidden />}
                          {t('card.openFault')}
                        </dt>
                        <dd className="flex items-center gap-2">
                          <span className="font-mono text-xs">{f.number}</span>
                          <FaultStatusBadge status={f.status} />
                          {f.awaitingParts && <AwaitingPartsBadge label={t('awaitingParts')} />}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {can('portal.report') && (
                    <div className="relative z-10 mt-auto border-t border-line p-3">
                      <LinkButton href={`/portal/elevators/${e.id}?report=1`} size="sm" variant="secondary" className="w-full">
                        <Siren className="size-4" aria-hidden />
                        {t('reportFault')}
                      </LinkButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

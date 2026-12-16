'use client';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, FileText, HardHat, Home, Siren, UserCheck, Wallet } from 'lucide-react';
import { BalanceText } from '@/components/account/parts';
import type { PortalAccountHome } from '@/lib/account';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { ColorName, LabelStatusBadge } from '@/components/inspections/badges';
import { LinkButton } from '@/components/ui/button';
import { ElevatorWorkBadge } from '@/components/work-orders/badges';
import { Alert, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { PortalHome } from '@/lib/portal';
import type { PortalWorkOrder } from '@/lib/work-orders';
import { useCan, useMe } from '@/lib/session';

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
          <Card key={b.id}>
            <div className="border-b border-line px-5 py-4">
              <h2 className="font-semibold">{b.name}</h2>
              <p className="text-[13px] text-muted">{[b.address, b.district, b.city].filter(Boolean).join(', ') || b.customer.name}</p>
            </div>
            <ul className="divide-y divide-line">
              {b.elevators.map((e) => (
                <li key={e.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center">
                  <Link href={`/portal/elevators/${e.id}`} className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{e.name}</span>
                      <span className="font-mono text-xs text-muted">{e.code}</span>
                      <RunStateBadge state={e.runState} />
                      <ElevatorWorkBadge status={e.workStatus} />
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                      <span className="inline-flex items-center gap-2 text-ink">
                        <ColorName color={e.labelColor} />
                        {e.labelStatus && e.labelStatus !== 'NONE' && <LabelStatusBadge status={e.labelStatus} />}
                      </span>
                      <span>{e.lastMaintenanceAt ? t('lastMaintenance', { date: d.date(e.lastMaintenanceAt) }) : t('noMaintenance')}</span>
                    </span>
                    {e.openFaults.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-2">
                        {e.openFaults.map((f) => (
                          <span key={f.id} className="inline-flex items-center gap-1 text-[13px]">
                            {f.trapped && <Siren className="size-3.5 text-danger" aria-hidden />}
                            {f.number} <FaultStatusBadge status={f.status} />
                          </span>
                        ))}
                      </span>
                    )}
                  </Link>
                  <div className="flex shrink-0 gap-2">
                    {can('portal.report') && (
                      <LinkButton href={`/portal/elevators/${e.id}?report=1`} size="sm" variant="secondary">
                        {t('reportFault')}
                      </LinkButton>
                    )}
                    <Link href={`/portal/elevators/${e.id}`} aria-label={t('details', { name: e.name })} className="hidden items-center text-muted sm:flex">
                      <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

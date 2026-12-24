'use client';
import { useQuery } from '@tanstack/react-query';
import {
  BadgeCheck,
  CalendarClock,
  ChevronRight,
  CircleAlert,
  CircleCheckBig,
  ClipboardCheck,
  CloudOff,
  Inbox,
  FileSignature,
  FileText,
  HardHat,
  Package,
  Send,
  Siren,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { FoldItem, useTabletScreen } from '@/components/ui/accordion';
import { FaultStatusBadge } from '@/components/faults/badges';
import { TopFaultsCard } from './top-faults';
import { WaitingPartsCard } from './waiting-parts';
import { QueryPending } from '@/components/ui/load-error';
import { Card, CardHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { FaultRow } from '@/lib/faults';
import { useDate } from '@/lib/format';
import type { OverviewPage } from '@/lib/inspections';
import type { ContractPage, NotStartedQuotes, QuoteListItem, QuoteStats } from '@/lib/quotes';
import { useDay } from '@/lib/quotes';
import { useApprovalInbox } from '@/lib/approval-inbox';
import { useCan } from '@/lib/session';
import type { Material } from '@/lib/stock';
import type { Page } from '@/lib/types';
import type { WorkOrderPage } from '@/lib/work-orders';

type FaultPage = Page<FaultRow> & { counts: { OPEN: number; ASSIGNED: number; IN_PROGRESS: number } };
type MaintenancePage = Page<unknown> & { counts: { PLANNED: number; IN_PROGRESS: number; COMPLETED: number }; when?: { OVERDUE: number } };

const STALE = 60_000;

/** İçinde bulunulan ay, Türkiye saatiyle (YYYY-MM). */
function currentPeriod() {
  const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', timeZone: 'Europe/Istanbul' }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
}

/** Liste uzunluğu; sayfa dolduysa "50+" gibi gösterilir. */
const countOf = (p: { items: unknown[]; nextCursor: string | null } | undefined) =>
  p ? (p.nextCursor ? `${p.items.length}+` : p.items.length) : undefined;

type Tone = 'danger' | 'warning';
type Attention = { key: string; icon: ReactNode; tone: Tone; count: number | string; href: string };

const toneDot: Record<Tone, string> = {
  danger: 'bg-danger-soft text-danger ring-danger/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
};

/**
 * Ana sayfa özet paneli: her birimden kısa sayılar, dikkat isteyenler ve yaklaşan bitişler.
 * Her blok yalnızca kişinin o birimi görme yetkisi varsa yüklenir ve gösterilir.
 */
export function DashboardOverview({ afterTiles }: { afterTiles?: ReactNode } = {}) {
  const t = useTranslations('dashboard.overview');
  const tc = useTranslations('common');
  const can = useCan();
  const d = useDate();
  const day = useDay();
  const period = currentPeriod();

  const seeFaults = can('fault.read');
  const seeMaintenance = can('maintenance.read');
  const seeQuotes = can('quote.read');
  const seeContracts = can('contract.read');
  const seeInspections = can('inspection.read');
  const seeStock = can('stock.read');
  const seeWorkOrders = can('workorder.read');
  // Onaylar kutusuyla aynı sorgular (menü rozetiyle paylaşılır; yetkisi olmayan kaynak sorgulanmaz).
  const inbox = useApprovalInbox();

  const faults = useQuery({ queryKey: ['dashboard', 'faults'], queryFn: () => api<FaultPage>('/faults?tab=open&limit=100'), enabled: seeFaults, staleTime: STALE });
  const maintenance = useQuery({
    queryKey: ['dashboard', 'maintenance', period],
    queryFn: () => api<MaintenancePage>(`/maintenance?period=${period}&limit=1`),
    enabled: seeMaintenance,
    staleTime: STALE,
  });
  const quoteStats = useQuery({ queryKey: ['quotes', 'stats'], queryFn: () => api<QuoteStats>('/quotes/stats'), enabled: seeQuotes, staleTime: STALE });
  const expiringQuotes = useQuery({
    queryKey: ['dashboard', 'quotes-expiring'],
    queryFn: () => api<Page<QuoteListItem>>('/quotes?view=expiring&days=7&limit=50'),
    enabled: seeQuotes,
    staleTime: STALE,
  });
  // Ar-Ge 19.12.2026: onaylanıp işe dönüşmemiş teklif (sözleşme/iş emri/arıza kaydı açılmamış) sahipsiz kalmasın.
  const notStarted = useQuery({ queryKey: ['quotes', 'not-started'], queryFn: () => api<NotStartedQuotes>('/quotes/not-started'), enabled: seeQuotes, staleTime: STALE });
  const contracts = useQuery({
    queryKey: ['dashboard', 'contracts-expiring'],
    queryFn: () => api<ContractPage>('/contracts?expiringWithin=30&limit=50'),
    enabled: seeContracts,
    staleTime: STALE,
  });
  const labels = useQuery({ queryKey: ['inspections', 'overview', 'summary'], queryFn: () => api<OverviewPage>('/inspections/overview?limit=1'), enabled: seeInspections, staleTime: STALE });
  const critical = useQuery({
    queryKey: ['dashboard', 'materials-critical'],
    queryFn: () => api<Page<Material>>('/materials?archived=false&belowCritical=true&limit=50'),
    enabled: seeStock,
    staleTime: STALE,
  });
  const overdue = useQuery({
    queryKey: ['dashboard', 'work-orders-overdue'],
    queryFn: () => api<WorkOrderPage>('/work-orders?overdue=true&limit=50'),
    enabled: seeWorkOrders,
    staleTime: STALE,
  });

  const fc = faults.data?.counts;
  const openFaults = fc ? fc.OPEN + fc.ASSIGNED + fc.IN_PROGRESS : undefined;
  const trapped = faults.data?.items.filter((f) => f.trapped).length ?? 0;
  const mc = maintenance.data?.counts;
  const mTotal = mc ? mc.PLANNED + mc.IN_PROGRESS + mc.COMPLETED : 0;
  const mPct = mc && mTotal ? Math.round((mc.COMPLETED / mTotal) * 100) : 0;
  const overdueMaintenance = maintenance.data?.when?.OVERDUE;
  // Veri hiç alınamadıysa sayı yerinde sonsuza dek "…" kalmaz: "—" ve altında "Bilgi yüklenemedi" (denetim 24.12, gorsel-01).
  const dead = (q: { isError: boolean; data: unknown; isFetching: boolean }) => q.isError && q.data === undefined && !q.isFetching;
  const n = (v: number | string | undefined, q?: Parameters<typeof dead>[0]) => (v === undefined ? (q && dead(q) ? '—' : '…') : v);
  const tileFailed = (q: Parameters<typeof dead>[0]) =>
    dead(q) ? (
      <span data-testid="tile-load-error" className="mt-1 block text-xs text-danger">
        {tc('loadError.short')}
      </span>
    ) : null;
  // "Onay bekleyen iş": işe dönüşmeyen teklif ve işlenemeyen saha kaydı kendi satırlarında ayrı sayılır.
  const { counts: ic, visible: iv } = inbox;
  const pendingApprovals = ic.staff + ic.parts + ic.portal + ic.inspections + ic.deletion;
  const seeApprovals = iv.staff || iv.parts || iv.portal || iv.inspections || iv.deletion;

  const candidates: (Attention | false | 0 | undefined)[] = [
    seeFaults && trapped > 0 && { key: 'trapped', icon: <Siren />, tone: 'danger' as const, count: trapped, href: '/faults?trapped=true' },
    seeFaults && fc && fc.OPEN > 0 && { key: 'pool', icon: <CircleAlert />, tone: 'danger' as const, count: fc.OPEN, href: '/faults?status=OPEN' },
    seeApprovals && !inbox.loading && pendingApprovals > 0 && { key: 'approvals', icon: <Inbox />, tone: 'warning' as const, count: pendingApprovals, href: '/staff/approvals' },
    iv.unprocessed && ic.unprocessed > 0 && { key: 'unprocessed', icon: <CloudOff />, tone: 'danger' as const, count: ic.unprocessed, href: '/field-unprocessed?status=OPEN' },
    seeInspections && labels.data && labels.data.counts.EXPIRED > 0 && { key: 'labelExpired', icon: <BadgeCheck />, tone: 'danger' as const, count: labels.data.counts.EXPIRED, href: '/inspections?labelStatus=EXPIRED' },
    seeWorkOrders && overdue.data && overdue.data.items.length > 0 && { key: 'overdueWork', icon: <HardHat />, tone: 'danger' as const, count: countOf(overdue.data)!, href: '/work-orders?tab=overdue' },
    seeQuotes && notStarted.data && notStarted.data.count > 0 && { key: 'quotesNotStarted', icon: <FileText />, tone: 'warning' as const, count: notStarted.data.count, href: '/quotes?view=not_started' },
    seeQuotes && expiringQuotes.data && expiringQuotes.data.items.length > 0 && { key: 'quotesExpiring', icon: <FileText />, tone: 'warning' as const, count: countOf(expiringQuotes.data)!, href: '/quotes?view=expiring' },
    seeContracts && contracts.data && contracts.data.items.length > 0 && { key: 'contractsEnding', icon: <FileSignature />, tone: 'warning' as const, count: countOf(contracts.data)!, href: '/contracts' },
    seeInspections && labels.data && labels.data.counts.DUE_SOON > 0 && { key: 'labelDueSoon', icon: <BadgeCheck />, tone: 'warning' as const, count: labels.data.counts.DUE_SOON, href: '/inspections?labelStatus=DUE_SOON' },
    seeStock && critical.data && critical.data.items.length > 0 && { key: 'stockCritical', icon: <Package />, tone: 'warning' as const, count: countOf(critical.data)!, href: '/stock/materials?belowCritical=true' },
  ];
  const attention = candidates.filter((x): x is Attention => !!x);
  // Kaynaklardan biri hiç alınamadıysa "dikkat isteyen yok" yazılmaz (denetim 24.12, web-kod-09). gorsel-01: kutuyu
  // besleyen bütün kaynaklar sayılır (etiket, iş emri, stok, işe dönüşmeyen teklif de); bir kısmı geldiyse gelenler
  // listelenir, altına "Bilgi yüklenemedi – Tekrar dene" satırı eklenir.
  const attentionSources = [seeFaults && faults, seeQuotes && expiringQuotes, seeQuotes && notStarted, seeContracts && contracts, seeInspections && labels, seeWorkOrders && overdue, seeStock && critical];
  const attentionFailed = attentionSources.some((q) => q && q.isError && q.data === undefined);
  const attentionLoading = (seeFaults && faults.isLoading) || (seeQuotes && expiringQuotes.isLoading) || (seeContracts && contracts.isLoading) || inbox.loading;

  // Yaklaşan bitişler: 7 gün içinde süresi dolacak teklifler + 30 gün içinde biten sözleşmeler, en yakın önce.
  const upcoming = [
    ...(expiringQuotes.data?.items ?? []).map((q) => ({
      id: `q-${q.id}`,
      href: `/quotes/${q.id}`,
      kind: 'quote' as const,
      number: q.displayNumber,
      who: q.customer.name,
      days: q.daysLeft ?? 0,
      date: q.validUntil,
    })),
    ...(contracts.data?.items ?? []).map((c) => ({
      id: `c-${c.id}`,
      href: `/contracts/${c.id}`,
      kind: 'contract' as const,
      number: c.number,
      who: c.customer.name,
      days: c.daysToEnd ?? 0,
      date: c.endDate,
    })),
  ]
    .sort((a, b) => a.days - b.days)
    .slice(0, 6);

  const showUpcoming = seeQuotes || seeContracts;
  // Saha personelinde "Bugünkü işlerim" kartı arızaları gösterir; burada yalnız etiket uyarıları kalırsa ve boşsa
  // "dikkat isteyen iş yok" yazısı yanlış güven veriyordu (kullanıcı denemesi, havuzda mahsur varken).
  const fieldOnly = !seeFaults && (can('fault.claim') || can('maintenance.perform'));
  // 19.12.2026 (Ar-Ge): "Aktif sözleşme" her gün aynıydı ve iş doğurmuyordu; yerine "Geciken bakım" geldi.
  const tiles = [seeFaults, seeMaintenance, seeMaintenance, seeQuotes].filter(Boolean).length;
  if (!tiles && !showUpcoming && !seeInspections && !seeStock && !seeWorkOrders && !seeApprovals && !iv.unprocessed) return afterTiles ? <div className="mb-6">{afterTiles}</div> : null;

  return (
    <div className="mb-8 flex flex-col gap-5">
      {tiles > 0 && (
        <div className={cn('grid grid-cols-2 gap-3', tiles >= 4 ? 'lg:grid-cols-4' : tiles === 3 ? 'lg:grid-cols-3' : '')}>
          {seeFaults && (
            <StatTile
              href="/faults"
              icon={<TriangleAlert />}
              tone="danger"
              alert={!!fc?.OPEN}
              label={t('tile.openFaults')}
              value={n(openFaults, faults)}
            >
              {tileFailed(faults)}
            </StatTile>
          )}
          {seeMaintenance && (
            <StatTile href="/maintenance" icon={<ClipboardCheck />} tone="success" label={t('tile.maintenance')} value={mc ? `${mc.COMPLETED}/${mTotal}` : n(undefined, maintenance)}>
              {tileFailed(maintenance)}
              {mc && mTotal > 0 && (
                <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-canvas">
                  <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${mPct}%` }} />
                </span>
              )}
            </StatTile>
          )}
          {seeMaintenance && (
            <StatTile
              href="/maintenance?when=OVERDUE"
              icon={<Wrench />}
              tone="danger"
              alert={!!overdueMaintenance}
              label={t('tile.overdueMaintenance')}
              value={n(overdueMaintenance ?? (maintenance.data ? 0 : undefined), maintenance)}
            >
              {tileFailed(maintenance)}
            </StatTile>
          )}
          {seeQuotes && <StatTile href="/quotes?view=awaiting" icon={<Send />} tone="warning" label={t('tile.awaitingQuotes')} value={n(quoteStats.data?.byStatus.SENT ?? (quoteStats.data ? 0 : undefined), quoteStats)}>{tileFailed(quoteStats)}</StatTile>}
        </div>
      )}
      {afterTiles}

      {!(fieldOnly && attention.length === 0) && (
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2" data-testid="attention-card">
          <CardHeader icon={<CircleAlert />} title={t('attention.title')} description={t('attention.description')} />
          {attentionLoading ? (
            <div className="flex flex-col gap-2 p-5">
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          ) : attentionFailed && attention.length === 0 ? (
            <QueryPending queries={attentionSources}>{null}</QueryPending>
          ) : attention.length === 0 ? (
            <div className="flex items-center gap-3 px-5 py-6">
              <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-success-soft text-success ring-1 ring-success/15 ring-inset">
                <CircleCheckBig className="size-5" />
              </span>
              <p className="text-sm text-muted">{t('attention.allClear')}</p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {attention.map((a) => (
                <li key={a.key}>
                  <Link href={a.href} className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-canvas">
                    <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset [&>svg]:size-[18px]', toneDot[a.tone])}>
                      {a.icon}
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-medium">{t(`attention.${a.key}`)}</span>
                    <span className={cn('text-lg font-semibold tabular-nums', a.tone === 'danger' ? 'text-danger' : 'text-warning')}>{a.count}</span>
                    <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
              {attentionFailed && (
                <li>
                  <QueryPending queries={attentionSources}>{null}</QueryPending>
                </li>
              )}
            </ul>
          )}
        </Card>

        {seeMaintenance && (
          <Card className="min-w-0">
            <CardHeader icon={<CalendarClock />} title={t('month.title')} />
            <div className="p-5">
              {mc ? (
                <>
                  <p className="flex items-baseline gap-2">
                    <span className="text-4xl font-semibold tabular-nums">%{mPct}</span>
                    <span className="text-sm text-muted">{t('month.done')}</span>
                  </p>
                  <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-canvas" aria-hidden>
                    <span className="bg-success" style={{ inlineSize: `${mTotal ? (mc.COMPLETED / mTotal) * 100 : 0}%` }} />
                    <span className="bg-warning" style={{ inlineSize: `${mTotal ? (mc.IN_PROGRESS / mTotal) * 100 : 0}%` }} />
                  </div>
                  <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                    {(
                      [
                        ['COMPLETED', 'bg-success'],
                        ['IN_PROGRESS', 'bg-warning'],
                        ['PLANNED', 'bg-line'],
                      ] as const
                    ).map(([k, dot]) => (
                      <div key={k} className="rounded-lg bg-canvas px-2 py-2.5">
                        <dt className="flex items-center justify-center gap-1.5 text-xs text-muted">
                          <span aria-hidden className={cn('size-2 rounded-full', dot)} />
                          {t(`month.${k}`)}
                        </dt>
                        <dd className="mt-0.5 text-lg font-semibold tabular-nums">{mc[k]}</dd>
                      </div>
                    ))}
                  </dl>
                  <Link href="/maintenance" className="mt-4 inline-flex items-center gap-1 tap-44 text-sm font-medium text-brand hover:underline">
                    {t('month.open')}
                    <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                  </Link>
                </>
              ) : (
                <QueryPending queries={[maintenance]}>
                  <Skeleton className="h-40" />
                </QueryPending>
              )}
            </div>
          </Card>
        )}
      </div>
      )}

      {(seeFaults || showUpcoming) && (
        <div className={cn('grid gap-5 lg:grid-cols-2', seeFaults && showUpcoming && 'xl:grid-cols-3')}>
          {seeFaults && (
            <Card className="min-w-0">
              <CardHeader
                icon={<TriangleAlert />}
                title={t('faults.title')}
                actions={
                  <Link href="/faults" className="tap-44 text-sm font-medium text-brand hover:underline">
                    {t('seeAll')}
                  </Link>
                }
              />
              {!faults.data ? (
                <QueryPending queries={[faults]}>
                  <Skeleton className="m-5 h-32" />
                </QueryPending>
              ) : faults.data.items.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted">{t('faults.empty')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {faults.data.items.slice(0, 5).map((f) => (
                    <li key={f.id}>
                      <Link href={`/faults/${f.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {f.elevator.building.name} – {f.elevator.name}
                          </span>
                          <span className="block truncate text-xs text-muted">
                            <span className="font-mono">{f.number}</span> · {d.relative(f.createdAt)}
                          </span>
                        </span>
                        {f.trapped && <span className="sr-only">{t('attention.trapped')}</span>}
                        <FaultStatusBadge status={f.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {seeFaults && <WaitingPartsCard />}
          {seeFaults && (
            <PhoneFold>
              <TopFaultsCard />
            </PhoneFold>
          )}
          {showUpcoming && (
            <PhoneFold>
            <Card className="min-w-0">
              <CardHeader icon={<CalendarClock />} title={t('upcoming.title')} description={t('upcoming.description')} />
              {(seeQuotes && !expiringQuotes.data) || (seeContracts && !contracts.data) ? (
                <QueryPending queries={[seeQuotes && expiringQuotes, seeContracts && contracts]}>
                  <Skeleton className="m-5 h-32" />
                </QueryPending>
              ) : upcoming.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted">{t('upcoming.empty')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {upcoming.map((u) => (
                    <li key={u.id}>
                      <Link href={u.href} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
                        <span
                          aria-hidden
                          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand ring-1 ring-brand/15 ring-inset [&>svg]:size-[18px]"
                        >
                          {u.kind === 'quote' ? <FileText /> : <FileSignature />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{u.who}</span>
                          <span className="block truncate text-xs text-muted">
                            {t(`upcoming.${u.kind}`)} · <span className="font-mono">{u.number}</span> · {day(u.date)}
                          </span>
                        </span>
                        <span className={cn('shrink-0 text-sm font-semibold tabular-nums', u.days <= 7 ? 'text-danger' : 'text-warning')}>
                          {u.days < 0 ? t('upcoming.passed') : t('upcoming.daysLeft', { days: u.days })}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            </PhoneFold>
          )}
        </div>
      )}
    </div>
  );
}

/** Telefonda kapalı başlayan kart (ekran-telefon-13: ana sayfa 4,5 ekrandı); başlığa dokununca açılır. Tablet ve bilgisayarda hep açık. */
function PhoneFold({ children }: { children: ReactNode }) {
  const tablet = useTabletScreen();
  const [open, setOpen] = useState(false);
  if (tablet) return <>{children}</>;
  return (
    <FoldItem open={open} onToggle={() => setOpen((o) => !o)}>
      {children}
    </FoldItem>
  );
}

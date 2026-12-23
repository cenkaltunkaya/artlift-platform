'use client';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, CalendarCheck, PhoneCall, CheckCircle2, CircleAlert, ClipboardCopy, FileText, Printer, Siren, Wallet, Wrench, XCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { NoAccess, ReportsBack } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useReportFormat } from '@/lib/reports';
import { useCan, useMe } from '@/lib/session';

type DaySummary = {
  date: string;
  today: boolean;
  faults: {
    opened: number;
    openedTrapped: number;
    resolved: number;
    officeClosed: number;
    cancelled: number;
    openNow: number;
    openTrapped: number;
    openUrgent: number;
    unassigned: number;
    list: {
      id: string;
      number: string;
      status: 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLVED' | 'CANCELLED';
      trapped: boolean;
      urgent: boolean;
      createdAt: string;
      elevatorCode: string;
      buildingName: string;
      assignee: { firstName: string; lastName: string } | null;
    }[];
  } | null;
  maintenance: { completed: number; plannedToday: number; plannedTodayOpen: number; monthOpen: number } | null;
  quotes: { sent: number; approved: number; rejected: number } | null;
  payments: { count: number; total: string; byMethod: Record<string, { count: number; total: string }> } | null;
  stock: { movements: number; received: number } | null;
  calls: { logged: number; callbackOpen: number; callbackDone: number } | null;
};

const STATUS_TONE = { OPEN: 'warning', ASSIGNED: 'brand', IN_PROGRESS: 'brand', RESOLVED: 'success', CANCELLED: 'neutral' } as const;

/**
 * Ofis gün sonu özeti (kullanıcı denemesi, ofis): seçilen günün arıza, bakım, teklif, tahsilat ve stok sayıları tek sayfada.
 * "Kopyala" WhatsApp'a yapıştırılacak düz metin üretir; "Yazdır" sayfayı basar. Bölümler okuma yetkisine göre görünür.
 */
export default function DaySummaryPage() {
  const t = useTranslations('reportPages.daySummary');
  const ts = useTranslations('faults.status');
  const tm = useTranslations('account.method');
  const fmt = useFormatter();
  const f = useReportFormat();
  const me = useMe();
  const can = useCan();
  const allowed = can('report.read');
  const [date, setDate] = useState('');
  const q = useQuery({
    queryKey: ['reports', 'day-summary', date],
    queryFn: () => api<DaySummary>(`/reports/day-summary${date ? `?date=${date}` : ''}`),
    enabled: allowed,
    refetchInterval: date ? false : 60_000,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const dayName = d ? fmt.dateTime(new Date(`${d.date}T12:00:00Z`), { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'Europe/Istanbul' }) : '';
  const methodName = (key: string) => {
    const [m, cur] = key.split(':');
    const name = tm.has(m as 'CASH') ? tm(m as 'CASH') : m!;
    return cur ? `${name} (${cur})` : name;
  };

  const copy = async () => {
    if (!d) return;
    const lines = [t('copy.title', { company: me.tenant.name, day: dayName })];
    if (d.faults) {
      lines.push(t('copy.faults', { opened: d.faults.opened, trapped: d.faults.openedTrapped, resolved: d.faults.resolved, cancelled: d.faults.cancelled }));
      lines.push(t('copy.openNow', { open: d.faults.openNow, unassigned: d.faults.unassigned, trapped: d.faults.openTrapped }));
    }
    if (d.maintenance) lines.push(t(d.today ? 'copy.maintenance' : 'copy.maintenanceDay', { completed: d.maintenance.completed, left: d.maintenance.plannedTodayOpen, month: d.maintenance.monthOpen }));
    if (d.quotes) lines.push(t('copy.quotes', { sent: d.quotes.sent, approved: d.quotes.approved, rejected: d.quotes.rejected }));
    if (d.payments) lines.push(t('copy.payments', { count: d.payments.count, total: f.money(d.payments.total) }));
    if (d.stock) lines.push(t('copy.stock', { movements: d.stock.movements, received: d.stock.received }));
    if (d.calls) lines.push(t('copy.calls', { logged: d.calls.logged, open: d.calls.callbackOpen }));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <ReportsBack />
      </div>
      <PageHeader
        icon={<CalendarCheck />}
        title={t('title')}
        description={d ? dayName : t('description')}
        actions={
          <>
            {/* Gün seçimi sayfanın ana süzgecidir: telefonda başlık satırında kalır (bakım ay seçici gibi); Kopyala/Yazdır "Diğer işlemler"de. */}
            <Input type="date" data-header-keep aria-label={t('date')} value={date || d?.date || ''} max={d?.today ? d.date : undefined} onChange={(e) => setDate(e.target.value)} className="h-10 w-auto! max-sm:h-9 print:hidden" />
            <Button variant="secondary" onClick={() => void copy()} disabled={!d} className="print:hidden">
              <ClipboardCopy className="size-4" aria-hidden />
              {t('copyButton')}
            </Button>
            <Button variant="secondary" onClick={() => window.print()} disabled={!d} className="print:hidden">
              <Printer className="size-4" aria-hidden />
              {t('print')}
            </Button>
          </>
        }
      />
      {!d ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          {d.faults && (
            <section className="flex flex-col gap-3" aria-labelledby="ds-faults">
              <h2 id="ds-faults" className="text-sm font-semibold text-muted">{t('faults')}</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile icon={<Siren />} tone="warning" label={d.faults.openedTrapped ? t('openedTrapped', { count: d.faults.openedTrapped }) : t('opened')} value={d.faults.opened} />
                <StatTile icon={<CheckCircle2 />} tone="success" label={t('resolved')} value={d.faults.resolved}>
                  {d.faults.officeClosed > 0 && <span className="mt-2 block text-[12px] text-muted">{t('resolvedOffice', { count: d.faults.officeClosed })}</span>}
                </StatTile>
                <StatTile icon={<XCircle />} tone="neutral" label={t('cancelled')} value={d.faults.cancelled} />
                <StatTile icon={<CircleAlert />} tone="danger" alert={d.faults.openTrapped > 0} label={t('openNow')} value={d.faults.openNow} href="/faults?tab=open">
                  <span className="mt-2 block text-[12px] text-muted">{t('openNowDetail', { trapped: d.faults.openTrapped, urgent: d.faults.openUrgent, unassigned: d.faults.unassigned })}</span>
                </StatTile>
              </div>
              <Card>
                <CardHeader title={t(d.today ? 'listTitle' : 'listTitleDay')} description={d.faults.opened > d.faults.list.length ? t('listMore', { shown: d.faults.list.length, count: d.faults.opened }) : undefined} />
                {d.faults.list.length === 0 ? (
                  <EmptyState title={t('noFaults')} />
                ) : (
                  <ul className="divide-y divide-line">
                    {d.faults.list.map((x) => (
                      <li key={x.id}>
                        <Link href={`/faults/${x.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-canvas/60 sm:px-5">
                          <span className="font-mono text-[13px] text-muted">{fmt.dateTime(new Date(x.createdAt), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' })}</span>
                          <span className="font-medium">{x.number}</span>
                          <span className="min-w-0 flex-1 truncate">
                            {x.buildingName} · {x.elevatorCode}
                          </span>
                          {x.trapped ? <Badge tone="danger">{t('trapped')}</Badge> : x.urgent ? <Badge tone="warning">{t('urgent')}</Badge> : null}
                          <Badge tone={STATUS_TONE[x.status]}>{ts(x.status)}</Badge>
                          <span className="w-36 truncate text-end text-muted">{x.assignee ? fullName(x.assignee) : '—'}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </section>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {d.maintenance && (
              <section className="flex flex-col gap-3" aria-labelledby="ds-maint">
                <h2 id="ds-maint" className="text-sm font-semibold text-muted">{t('maintenance')}</h2>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <StatTile compact icon={<Wrench />} tone="success" label={t('completed')} value={d.maintenance.completed} />
                  <StatTile compact icon={<CalendarCheck />} tone="warning" alert={d.maintenance.plannedTodayOpen > 0} label={t(d.today ? 'plannedLeft' : 'plannedLeftDay')} value={d.maintenance.plannedTodayOpen} href="/maintenance" />
                  <StatTile compact icon={<CalendarCheck />} tone="neutral" label={t('monthOpen')} value={d.maintenance.monthOpen} />
                </div>
              </section>
            )}
            {d.quotes && (
              <section className="flex flex-col gap-3" aria-labelledby="ds-quotes">
                <h2 id="ds-quotes" className="text-sm font-semibold text-muted">{t('quotes')}</h2>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <StatTile compact icon={<FileText />} label={t('sent')} value={d.quotes.sent} />
                  <StatTile compact icon={<CheckCircle2 />} tone="success" label={t('approved')} value={d.quotes.approved} />
                  <StatTile compact icon={<XCircle />} tone="neutral" label={t('rejected')} value={d.quotes.rejected} />
                </div>
              </section>
            )}
            {d.payments && (
              <section className="flex flex-col gap-3" aria-labelledby="ds-pay">
                <h2 id="ds-pay" className="text-sm font-semibold text-muted">{t('payments')}</h2>
                <Card>
                  <div className="flex items-center gap-3.5 p-4 sm:p-5">
                    <span aria-hidden className="flex size-11 items-center justify-center rounded-xl bg-success-soft text-success [&>svg]:size-5">
                      <Wallet />
                    </span>
                    <span>
                      <span className="block text-2xl leading-tight font-semibold tabular-nums">{f.money(d.payments.total)}</span>
                      <span className="block text-[13px] text-muted">{t('paymentCount', { count: d.payments.count })}</span>
                    </span>
                  </div>
                  {Object.keys(d.payments.byMethod).length > 0 && (
                    <ul className="divide-y divide-line border-t border-line text-sm">
                      {Object.entries(d.payments.byMethod).map(([k, v]) => (
                        <li key={k} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
                          <span>
                            {methodName(k)} <span className="text-muted">· {v.count}</span>
                          </span>
                          <span className="tabular-nums">{k.includes(':') ? `${v.total} ${k.split(':')[1]}` : f.money(v.total)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </section>
            )}
            {d.stock && (
              <section className="flex flex-col gap-3" aria-labelledby="ds-stock">
                <h2 id="ds-stock" className="text-sm font-semibold text-muted">{t('stock')}</h2>
                <div className="grid grid-cols-2 gap-3">
                  <StatTile icon={<ArrowLeftRight />} label={t('movements')} value={d.stock.movements} href="/stock/movements" />
                  <StatTile icon={<ArrowLeftRight />} tone="success" label={t('received')} value={d.stock.received} />
                </div>
              </section>
            )}
            {d.calls && (
              <section className="flex flex-col gap-3" aria-labelledby="ds-calls">
                <h2 id="ds-calls" className="text-sm font-semibold text-muted">{t('calls')}</h2>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <StatTile compact icon={<PhoneCall />} label={t('callsLogged')} value={d.calls.logged} />
                  <StatTile compact icon={<PhoneCall />} tone="warning" alert={d.calls.callbackOpen > 0} label={t('callbackOpen')} value={d.calls.callbackOpen} href="/calls" />
                  <StatTile compact icon={<CheckCircle2 />} tone="success" label={t('callbackDone')} value={d.calls.callbackDone} />
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}

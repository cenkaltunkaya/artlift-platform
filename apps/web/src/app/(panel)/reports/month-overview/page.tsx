'use client';
import { ReportsTabs } from '@/components/section-tabs';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange, CheckCircle2, CircleAlert, ClipboardCopy, Clock, FileDown, FileSignature, Inbox, Siren, Timer, TrendingUp, Wallet, Wrench, Receipt, HandCoins, Package } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PdfButton } from '@/components/pdf-actions';
import { Delta, NoAccess } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useReportFormat } from '@/lib/reports';
import { useCan, useMe } from '@/lib/session';

type Vs<T> = { value: T; previous: T; change: number | null };
type MonthOverview = {
  month: string;
  previousMonth: string;
  current: boolean;
  work: {
    maintenance: { planned: Vs<number>; completed: Vs<number>; overdue: Vs<number>; skipped: Vs<number> } | null;
    faults: {
      opened: Vs<number>;
      closed: Vs<number>;
      open: Vs<number>;
      trapped: Vs<number>;
      avgArrivalMinutes: Vs<number | null>;
      overTarget: Vs<number>;
      arrivalCount: number;
    } | null;
    approvals: number | null;
  };
  money: {
    expectedMonthly: (Vs<string> & { elevators: number }) | null;
    revenue: Vs<string> | null;
    revenueGross: Vs<string> | null;
    payments: (Vs<string> & { count: number }) | null;
    collectionRate: Vs<number | null> | null;
    staffExpense: (Vs<string> & { count: number }) | null;
    advancesPaid: (Vs<string> & { count: number }) | null;
    profit: {
      revenue: string;
      materialCost: Vs<string>;
      otherExpense: string;
      realProfit: Vs<string>;
      costMissing: boolean;
      estimated: boolean;
    } | null;
  };
};

/**
 * Ar-Ge tur 9: patronun ay özeti. Ayın işleri (bakım, arıza, onay) ve parası (beklenen gelir, ciro, tahsilat,
 * harcama, gerçek kâr) tek sayfada, geçen ayla kıyaslı. "Kopyala" WhatsApp metni üretir (gün sonu özetiyle aynı desen),
 * PDF iç belgedir. Bölümler sunucuda izne göre gelir (yoksa null); kâr satırı yalnız kârlılık izni olana.
 */
export default function MonthOverviewPage() {
  const t = useTranslations('reportPages.monthOverview');
  const fmt = useFormatter();
  const f = useReportFormat();
  const me = useMe();
  const can = useCan();
  const allowed = can('report.dashboard');
  const [month, setMonth] = useState('');
  const q = useQuery({
    queryKey: ['reports', 'month-overview', month],
    queryFn: () => api<MonthOverview>(`/reports/month-overview${month ? `?month=${month}` : ''}`),
    enabled: allowed,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const monthName = (m: string) => fmt.dateTime(new Date(`${m}-15T12:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' });
  const minutes = (v: number | null) => (v === null ? '—' : t('avgArrivalValue', { minutes: f.num(v, 0) }));

  /** Kutucuğun altındaki "geçen ay" satırı: ok, yüzde ve geçen ayın değeri. */
  const vsLine = <T,>(c: Vs<T>, show: (v: T) => string, inverse?: boolean) => (
    <span className="mt-2 block border-t border-line pt-2">
      <Delta change={c.change} label={t('vsPrevious', { value: show(c.previous) })} inverse={inverse} />
    </span>
  );
  const n = (v: number) => f.num(v, 0);

  const copy = async () => {
    if (!d) return;
    const w = d.work;
    const m = d.money;
    const was = (v: string) => t('copy.vs', { value: v });
    const lines = [t('copy.title', { company: me.tenant.name, month: monthName(d.month) })];
    if (w.maintenance)
      lines.push(t('copy.maintenance', { completed: w.maintenance.completed.value, planned: w.maintenance.planned.value, overdue: w.maintenance.overdue.value }));
    if (w.faults) {
      lines.push(t('copy.faults', { opened: w.faults.opened.value, closed: w.faults.closed.value, open: w.faults.open.value, trapped: w.faults.trapped.value }));
      lines.push(t('copy.arrival', { minutes: w.faults.avgArrivalMinutes.value === null ? '—' : f.num(w.faults.avgArrivalMinutes.value, 0), over: w.faults.overTarget.value }));
    }
    if (w.approvals !== null) lines.push(t('copy.approvals', { count: w.approvals }));
    if (m.expectedMonthly) lines.push(t('copy.expected', { amount: f.money(m.expectedMonthly.value) }));
    if (m.revenue && m.payments && m.collectionRate)
      lines.push(`${t('copy.revenue', { revenue: f.money(m.revenue.value), payments: f.money(m.payments.value), rate: f.pct(m.collectionRate.value) })} ${was(f.money(m.revenue.previous))}`);
    else if (m.revenue) lines.push(`${t('copy.revenueOnly', { revenue: f.money(m.revenue.value) })} ${was(f.money(m.revenue.previous))}`);
    else if (m.payments) lines.push(t('copy.paymentsOnly', { payments: f.money(m.payments.value) }));
    if (m.staffExpense) lines.push(t('copy.expense', { amount: f.money(m.staffExpense.value) }));
    if (m.profit) lines.push(`${t('copy.profit', { amount: f.money(m.profit.realProfit.value) })} ${was(f.money(m.profit.realProfit.previous))}`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  const section = (id: string, title: string, children: ReactNode) => (
    <section className="flex flex-col gap-3" aria-labelledby={id}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {title}
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">{children}</div>
    </section>
  );
  const w = d?.work;
  const m = d?.money;

  return (
    <div className="flex flex-col gap-6">
      <ReportsTabs />
      <PageHeader
        icon={<CalendarRange />}
        title={t('title')}
        description={d ? monthName(d.month) : t('description')}
        actions={
          <>
            {/* Ay seçimi sayfanın ana süzgecidir: telefonda başlık satırında kalır (gün özeti gibi); Kopyala/PDF "Diğer işlemler"de. */}
            <Input
              type="month"
              data-header-keep
              aria-label={t('month')}
              value={month || d?.month || ''}
              max={d?.current ? d.month : undefined}
              onChange={(e) => setMonth(e.target.value)}
              className="h-10 w-auto! max-sm:h-9"
            />
            <Button variant="secondary" onClick={() => void copy()} disabled={!d}>
              <ClipboardCopy className="size-4" aria-hidden />
              {t('copyButton')}
            </Button>
            <PdfButton
              url={`/api/v1/reports/month-overview/pdf${d ? `?month=${d.month}` : ''}`}
              filename={`ay-ozeti_${d?.month ?? ''}.pdf`}
              label={t('pdf')}
              disabled={!d}
              icon={<FileDown className="size-4" aria-hidden />}
            />
          </>
        }
      />
      {!d || !w || !m ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          {!d.current && <p className="text-[13px] text-muted">{t('pastMonthNote')}</p>}
          {(w.maintenance || w.faults || w.approvals !== null) &&
            section(
              'mo-work',
              t('work'),
              <>
                {w.maintenance && (
                  <>
                    <StatTile compact icon={<Wrench />} tone="success" label={t('maintenanceCompleted')} value={n(w.maintenance.completed.value)} href={d.current ? '/maintenance' : `/maintenance?period=${d.month}`}>
                      <span className="mt-1 block text-[12px] text-muted">{t('maintenanceCompletedOf', { planned: w.maintenance.planned.value })}{w.maintenance.skipped.value > 0 && ` · ${t('maintenanceSkipped', { count: w.maintenance.skipped.value })}`}</span>
                      {vsLine(w.maintenance.completed, n)}
                    </StatTile>
                    <StatTile compact icon={<Clock />} tone="warning" alert={w.maintenance.overdue.value > 0} label={t('maintenanceOverdue')} value={n(w.maintenance.overdue.value)} href={d.current ? '/maintenance?when=OVERDUE' : undefined}>
                      <span className="mt-1 block text-[12px] text-muted">{t(d.current ? 'maintenanceOverdueNow' : 'maintenanceOverdueEnd')}</span>
                      {vsLine(w.maintenance.overdue, n, true)}
                    </StatTile>
                  </>
                )}
                {w.faults && (
                  <>
                    <StatTile compact icon={<Siren />} tone="warning" label={t('faultsOpened')} value={n(w.faults.opened.value)}>
                      {vsLine(w.faults.opened, n, true)}
                    </StatTile>
                    <StatTile compact icon={<CheckCircle2 />} tone="success" label={t('faultsClosed')} value={n(w.faults.closed.value)}>
                      {vsLine(w.faults.closed, n)}
                    </StatTile>
                    <StatTile compact icon={<CircleAlert />} tone="danger" alert={w.faults.open.value > 0} label={t(d.current ? 'faultsOpenNow' : 'faultsOpenEnd')} value={n(w.faults.open.value)} href={d.current ? '/faults?tab=open' : undefined}>
                      {vsLine(w.faults.open, n, true)}
                    </StatTile>
                    <StatTile compact icon={<Siren />} tone="danger" alert={w.faults.trapped.value > 0} label={t('faultsTrapped')} value={n(w.faults.trapped.value)}>
                      {vsLine(w.faults.trapped, n, true)}
                    </StatTile>
                    <StatTile compact icon={<Timer />} tone="neutral" label={t('avgArrival')} value={minutes(w.faults.avgArrivalMinutes.value)}>
                      <span className="mt-1 block text-[12px] text-muted">{t('avgArrivalHint', { count: w.faults.arrivalCount })}</span>
                      {vsLine(w.faults.avgArrivalMinutes, minutes, true)}
                    </StatTile>
                    <StatTile compact icon={<Timer />} tone="danger" alert={w.faults.overTarget.value > 0} label={t('overTarget')} value={n(w.faults.overTarget.value)}>
                      <span className="mt-1 block text-[12px] text-muted">{t('overTargetHint')}</span>
                      {vsLine(w.faults.overTarget, n, true)}
                    </StatTile>
                  </>
                )}
                {w.approvals !== null && (
                  <StatTile compact icon={<Inbox />} tone="warning" alert={w.approvals > 0} label={t('approvals')} value={n(w.approvals)} href="/staff/approvals">
                    <span className="mt-1 block text-[12px] text-muted">{t('approvalsHint')}</span>
                  </StatTile>
                )}
              </>,
            )}
          {(m.expectedMonthly || m.revenue || m.payments || m.staffExpense || m.advancesPaid) &&
            section(
              'mo-money',
              t('money'),
              <>
                {m.expectedMonthly && (
                  <StatTile compact icon={<FileSignature />} label={t('expectedMonthly')} value={f.moneyShort(m.expectedMonthly.value)} href="/reports/maintenance-revenue">
                    <span className="mt-1 block text-[12px] text-muted">{t('expectedMonthlyHint', { count: m.expectedMonthly.elevators })}</span>
                    {vsLine(m.expectedMonthly, f.moneyShort)}
                  </StatTile>
                )}
                {m.revenue && (
                  <StatTile compact icon={<TrendingUp />} label={t('revenue')} value={f.moneyShort(m.revenue.value)} href={`/reports/revenue?period=custom&from=${d.month}-01&to=${d.month}-${new Date(Date.UTC(Number(d.month.slice(0, 4)), Number(d.month.slice(5, 7)), 0)).getUTCDate()}`}>
                    <span className="mt-1 block text-[12px] text-muted">{t('revenueHint')}</span>
                    {vsLine(m.revenue, f.moneyShort)}
                  </StatTile>
                )}
                {m.payments && (
                  <StatTile compact icon={<Wallet />} tone="success" label={t('payments')} value={f.moneyShort(m.payments.value)}>
                    <span className="mt-1 block text-[12px] text-muted">{t('paymentsHint', { count: m.payments.count })}</span>
                    {vsLine(m.payments, f.moneyShort)}
                  </StatTile>
                )}
                {m.collectionRate && (
                  <StatTile compact icon={<Wallet />} tone="success" label={t('collectionRate')} value={f.pct(m.collectionRate.value)}>
                    <span className="mt-1 block text-[12px] text-muted">{t('collectionRateHint')}</span>
                    {vsLine(m.collectionRate, f.pct)}
                  </StatTile>
                )}
                {m.staffExpense && (
                  <StatTile compact icon={<Receipt />} tone="warning" label={t('staffExpense')} value={f.moneyShort(m.staffExpense.value)} href="/staff/expenses">
                    <span className="mt-1 block text-[12px] text-muted">{t('staffExpenseHint', { count: m.staffExpense.count })}</span>
                    {vsLine(m.staffExpense, f.moneyShort, true)}
                  </StatTile>
                )}
                {m.advancesPaid && (
                  <StatTile compact icon={<HandCoins />} tone="neutral" label={t('advancesPaid')} value={f.moneyShort(m.advancesPaid.value)}>
                    <span className="mt-1 block text-[12px] text-muted">{t('advancesPaidHint', { count: m.advancesPaid.count })}</span>
                  </StatTile>
                )}
              </>,
            )}
          {m.profit && (
            <section className="flex flex-col gap-3" aria-labelledby="mo-profit">
              <h2 id="mo-profit" className="text-sm font-semibold text-muted">
                {t('profit')}
              </h2>
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                <StatTile compact icon={<Package />} tone="neutral" label={t('materialCost')} value={f.moneyShort(m.profit.materialCost.value)} href="/reports/profit">
                  {vsLine(m.profit.materialCost, f.moneyShort, true)}
                </StatTile>
                <StatTile
                  compact
                  icon={<TrendingUp />}
                  tone={Number(m.profit.realProfit.value) < 0 ? 'danger' : 'success'}
                  alert={Number(m.profit.realProfit.value) < 0}
                  label={t('realProfit')}
                  value={f.moneyShort(m.profit.realProfit.value)}
                  href="/reports/profit"
                >
                  <span className="mt-1 block text-[12px] text-muted">{t('realProfitHint', { revenue: f.moneyShort(m.profit.revenue) })}</span>
                  {vsLine(m.profit.realProfit, f.moneyShort)}
                </StatTile>
              </div>
              <Card className="px-4 py-3 text-[13px] text-muted sm:px-5">
                <p>{t('profitNote')}</p>
                {m.profit.costMissing && <p className="mt-1 text-warning">{t('costMissing')}</p>}
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}

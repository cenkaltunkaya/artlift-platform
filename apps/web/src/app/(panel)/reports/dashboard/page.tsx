'use client';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowUpDown,
  BadgeCheck,
  FileWarning,
  Banknote,
  ChevronRight,
  ClipboardCheck,
  FileDown,
  FileText,
  Gauge,
  HandCoins,
  HardHat,
  MessageSquareText,
  Package,
  ReceiptText,
  TrendingUp,
  TriangleAlert,
  Users,
  Wallet,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Bar, Comparisons, MonthBars, NoAccess, PeriodPicker } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { sharePdf } from '@/lib/account';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { drillHref, useReportFormat, useReportParams, type Compared, type Dashboard } from '@/lib/reports';
import { useCan } from '@/lib/session';

type Tone = 'brand' | 'success' | 'warning' | 'danger' | 'neutral';
const iconTone: Record<Tone, string> = {
  neutral: 'bg-canvas text-muted ring-line',
  brand: 'bg-brand-soft text-brand ring-brand/15',
  success: 'bg-success-soft text-success ring-success/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
  danger: 'bg-danger-soft text-danger ring-danger/15',
};

/** Panel kutucuğu: büyük sayı, kısa etiket, karşılaştırma; dokununca o sayıyı oluşturan liste açılır. */
function Kpi({
  icon,
  label,
  value,
  href,
  tone = 'brand',
  compared,
  monthly,
  inverse,
  children,
  testId,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  href?: string;
  tone?: Tone;
  compared?: Pick<Compared, 'changePrevious' | 'changePreviousYear'>;
  monthly: boolean;
  inverse?: boolean;
  children?: ReactNode;
  testId?: string;
}) {
  const body = (
    <>
      <span className="flex items-start gap-3">
        <span aria-hidden className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset [&>svg]:size-5', iconTone[tone])}>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-snug text-muted">{label}</span>
          <span className="block text-2xl leading-tight font-semibold tabular-nums break-words" data-testid={testId ? `${testId}-value` : undefined}>
            {value}
          </span>
        </span>
        {href && <ChevronRight className="mt-1 size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />}
      </span>
      {children}
      {compared && <Comparisons c={compared} monthly={monthly} inverse={inverse} />}
    </>
  );
  const base = 'flex min-w-0 flex-col rounded-xl border border-line bg-surface p-4 text-start shadow-xs';
  return href ? (
    <Link href={href} data-testid={testId} className={cn(base, 'transition-colors hover:border-brand/40 focus-visible:border-brand')}>
      {body}
    </Link>
  ) : (
    <div data-testid={testId} className={base}>
      {body}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  );
}

/** Kutucuk içindeki küçük satır (etiket — değer). */
function Line({ label, value, tone }: { label: string; value: ReactNode; tone?: 'danger' | 'warning' }) {
  return (
    <span className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="min-w-0 truncate text-muted">{label}</span>
      <span className={cn('shrink-0 font-medium tabular-nums', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-warning')}>{value}</span>
    </span>
  );
}

/**
 * Yönetim paneli (B.3): yalnız yetkili. Dönem seçilir; her kutucukta geçen dönem ve geçen yılın aynı dönemiyle
 * karşılaştırma; kutucuğa dokununca sayıyı oluşturan liste açılır (toplamı panelle aynı). Telefonda yukarıdan aşağı okunur.
 */
function DashboardView() {
  const t = useTranslations('reportPages.dash');
  const tk = useTranslations('reportPages.revenueKind');
  const tm = useTranslations('account.method');
  const tq = useTranslations('quotes.type');
  const f = useReportFormat();
  const fmt = useFormatter();
  const day = useDay();
  const errorText = useErrorText();
  const can = useCan();
  const { period, from, to, set, customReady, periodQuery } = useReportParams('/reports/dashboard', 'this_month');
  const [vat, setVat] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const allowed = can('report.dashboard');
  const q = useQuery({
    queryKey: ['reports', 'dashboard', periodQuery().toString()],
    queryFn: () => api<Dashboard>(`/reports/dashboard?${periodQuery()}`),
    enabled: allowed && customReady,
    placeholderData: keepPreviousData,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const monthly =
    !!d &&
    d.period.from.slice(0, 7) === d.period.to.slice(0, 7) &&
    d.comparison.previous.from.slice(0, 7) === d.comparison.previous.to.slice(0, 7);
  const money = d?.money;
  const rev = money ? (vat ? money.revenue.gross : money.revenue) : null;
  const pdf = async () => {
    setPdfBusy(true);
    try {
      await sharePdf(`/api/v1/reports/dashboard/pdf?${periodQuery()}`, `yonetim-paneli_${d?.period.from ?? ''}.pdf`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPdfBusy(false);
    }
  };
  const minutes = (v: number | null) => (v === null ? '—' : t('minutes', { n: v }));
  const durationLine = (label: string, x: { avg: number | null; median: number | null; count: number }) => (
    <Line label={label} value={x.count ? t('avgMedian', { avg: minutes(x.avg), median: minutes(x.median) }) : '—'} />
  );
  const time = d ? fmt.dateTime(new Date(d.generatedAt), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }) : '';
  const agingKeys = ['d0_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
  const agingTone = ['success', 'brand', 'warning', 'danger'] as const;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<Gauge />}
        title={t('title')}
        description={t('description')}
        actions={
          <Button variant="secondary" loading={pdfBusy} disabled={!d} onClick={pdf}>
            <FileDown className="size-4" aria-hidden />
            {t('pdf')}
          </Button>
        }
      />
      <Card className="flex flex-col gap-3 p-4 sm:p-5">
        <PeriodPicker period={period} from={from} to={to} onChange={set} fallback={d?.period} />
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-muted">{d ? t('range', { from: day(d.period.from), to: day(d.period.to) }) : '…'}</span>
          {money && (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium">
              <input type="checkbox" className="size-5 accent-(--brand)" checked={vat} onChange={(e) => setVat(e.target.checked)} />
              {t('vatToggle')}
            </label>
          )}
        </div>
      </Card>

      {!d ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : (
        <>
          {money && rev && (
            <Section title={t('money')}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Kpi
                  testId="kpi-revenue"
                  icon={<TrendingUp />}
                  label={vat ? t('revenueGross') : t('revenue')}
                  value={f.money(rev.value)}
                  href={drillHref(money.revenue.drill)}
                  compared={rev}
                  monthly={monthly}
                >
                  <span className="mt-3 flex flex-col gap-1">
                    {Object.entries(money.revenue.byKind)
                      .filter(([, v]) => Number(v.net) !== 0)
                      .map(([k, v]) => (
                        <Line key={k} label={tk(k as 'MAINTENANCE')} value={f.money(vat ? v.gross : v.net)} />
                      ))}
                  </span>
                </Kpi>
                {money.payments && (
                  <Kpi
                    testId="kpi-payments"
                    icon={<HandCoins />}
                    tone="success"
                    label={t('payments')}
                    value={f.money(money.payments.value)}
                    href={drillHref(money.payments.drill)}
                    compared={money.payments}
                    monthly={monthly}
                  >
                    <span className="mt-3 flex flex-col gap-1">
                      {Object.entries(money.payments.byMethod).map(([k, v]) => (
                        <Line key={k} label={tm(k as 'CASH')} value={f.money(v)} />
                      ))}
                    </span>
                  </Kpi>
                )}
                <Kpi
                  testId="kpi-balance"
                  icon={<Wallet />}
                  tone="warning"
                  label={t('openBalance')}
                  value={f.money(money.openBalance.total)}
                  href={drillHref(money.openBalance.drill)}
                  monthly={monthly}
                >
                  <span className="mt-3 flex flex-col gap-1.5">
                    {agingKeys.map((k, i) => (
                      <span key={k} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2 text-[12px]">
                        <span className="text-muted">{t(`aging.${k}`)}</span>
                        <Bar value={Number(money.openBalance.aging[k])} max={Math.max(1, Number(money.openBalance.total))} tone={agingTone[i]} />
                        <span className="tabular-nums">{f.moneyShort(money.openBalance.aging[k])}</span>
                      </span>
                    ))}
                  </span>
                </Kpi>
                {money.staffCash && (
                  <Kpi
                    icon={<Banknote />}
                    tone={money.staffCash.count ? 'danger' : 'neutral'}
                    label={t('staffCash')}
                    value={f.money(money.staffCash.total)}
                    href={drillHref(money.staffCash.drill)}
                    monthly={monthly}
                  >
                    <span className="mt-2 block text-[13px] text-muted">
                      {money.staffCash.count ? t('staffCashHint', { count: money.staffCash.count, days: money.staffCash.oldestDays ?? 0 }) : t('staffCashNone')}
                    </span>
                  </Kpi>
                )}
                <Kpi
                  icon={<ReceiptText />}
                  tone="neutral"
                  label={t('toInvoice')}
                  value={f.money(vat ? money.toInvoice.gross : money.toInvoice.net)}
                  href={drillHref(money.toInvoice.drill)}
                  monthly={monthly}
                >
                  <span className="mt-2 block text-[13px] text-muted">{t('entries', { count: money.toInvoice.count })}</span>
                </Kpi>
                {money.openBalance.topDebtors.length > 0 && (
                  <Card className="min-w-0 p-4">
                    <p className="mb-2 text-[13px] font-medium text-muted">{t('topDebtors')}</p>
                    <ol className="flex flex-col gap-1">
                      {money.openBalance.topDebtors.map((x) => (
                        <li key={x.customer.id}>
                          <Link href={`/account/customers/${x.customer.id}`} className="flex min-h-9 items-center justify-between gap-3 text-sm hover:text-brand">
                            <span className="min-w-0 truncate">{x.customer.name}</span>
                            <span className="shrink-0 font-medium tabular-nums">{f.money(x.amount)}</span>
                          </Link>
                        </li>
                      ))}
                    </ol>
                  </Card>
                )}
              </div>
              <p className="text-[12px] text-muted">{vat ? t('vatIncludedNote') : t('vatNote')}</p>
            </Section>
          )}

          {(d.maintenance || d.faults || d.quotes || d.workOrders || d.inspections) && (
            <Section title={t('work')}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.maintenance && (
                  <Kpi
                    testId="kpi-maintenance"
                    icon={<ClipboardCheck />}
                    tone="success"
                    label={t('completion')}
                    value={f.pct(d.maintenance.completionRate.value)}
                    href={drillHref(d.maintenance.drill)}
                    compared={d.maintenance.completionRate}
                    monthly={monthly}
                  >
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('completedOf')} value={`${d.maintenance.completed} / ${d.maintenance.total}`} />
                      <Line label={t('unsigned')} value={f.pct(d.maintenance.unsignedRate)} tone={d.maintenance.unsigned ? 'warning' : undefined} />
                      <Line label={t('qrSkipped')} value={f.pct(d.maintenance.qrSkippedRate)} />
                      <Line label={t('far')} value={f.pct(d.maintenance.farRate)} />
                    </span>
                    <span className="mt-3 block">
                      <MonthBars
                        label={t('trend')}
                        max={100}
                        format={(v) => f.pct(v)}
                        items={d.maintenance.trend.map((x) => ({ key: x.period, short: x.period.slice(5), value: x.rate, title: x.period }))}
                      />
                    </span>
                  </Kpi>
                )}
                {d.faults && (
                  <Kpi
                    testId="kpi-faults"
                    icon={<TriangleAlert />}
                    tone="danger"
                    label={t('faultsOpened')}
                    value={f.num(d.faults.opened.value)}
                    href={drillHref(d.faults.drill)}
                    compared={d.faults.opened}
                    inverse
                    monthly={monthly}
                  >
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('trapped')} value={d.faults.trapped.value} tone={d.faults.trapped.value ? 'danger' : undefined} />
                      {durationLine(t('claim'), d.faults.claim)}
                      {durationLine(t('arrival'), d.faults.arrival)}
                      {durationLine(t('arrivalTrapped'), d.faults.arrivalTrapped)}
                      {durationLine(t('resolution'), d.faults.resolution)}
                    </span>
                  </Kpi>
                )}
                {d.quotes && (
                  <Kpi
                    icon={<FileText />}
                    label={t('conversion')}
                    value={f.pct(d.quotes.conversion.value)}
                    href="/reports/quote-conversion"
                    compared={d.quotes.conversion}
                    monthly={monthly}
                  >
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('quotesSent')} value={`${d.quotes.sent.value} · ${f.moneyShort(d.quotes.sentAmount.value)}`} />
                      <Line label={t('quotesDecided')} value={t('approvedRejected', { a: d.quotes.approved, r: d.quotes.rejected })} />
                      <Line label={t('quotesPending')} value={`${d.quotes.pending.count} · ${f.moneyShort(d.quotes.pending.amount)}`} />
                      {Object.entries(d.quotes.byType)
                        .filter(([, v]) => v.sent > 0)
                        .map(([k, v]) => (
                          <Line key={k} label={tq(k as 'MAINTENANCE')} value={`${v.sent} · ${f.pct(v.conversion)}`} />
                        ))}
                    </span>
                  </Kpi>
                )}
                {d.workOrders && (
                  <Kpi
                    icon={<HardHat />}
                    tone="warning"
                    label={t('woDelivered')}
                    value={f.num(d.workOrders.delivered.value)}
                    href={drillHref(d.workOrders.drill)}
                    compared={d.workOrders.delivered}
                    monthly={monthly}
                  >
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('woOpen')} value={d.workOrders.open} />
                      <Line label={t('woInProgress')} value={d.workOrders.inProgress} />
                      <Line label={t('woOnHold')} value={d.workOrders.onHold} />
                      <Line label={t('woOverdue')} value={d.workOrders.overdue} tone={d.workOrders.overdue ? 'danger' : undefined} />
                    </span>
                  </Kpi>
                )}
                {d.inspections && (
                  <Kpi
                    icon={<BadgeCheck />}
                    tone={d.inspections.expired ? 'danger' : 'success'}
                    label={t('labelsExpired')}
                    value={d.inspections.expired}
                    href={drillHref(d.inspections.drill)}
                    monthly={monthly}
                  >
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('labelsDueSoon')} value={d.inspections.dueSoon} />
                      <Line label={t('labelsRed')} value={d.inspections.red} tone={d.inspections.red ? 'danger' : undefined} />
                      <Line label={t('labelsYellow')} value={d.inspections.yellow} tone={d.inspections.yellow ? 'warning' : undefined} />
                    </span>
                  </Kpi>
                )}
              </div>
            </Section>
          )}

          {(d.stock || d.elevators) && (
            <Section title={t('assets')}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.stock?.value && (
                  <Kpi icon={<Package />} label={t('stockValue')} value={f.money(d.stock.value.total)} href="/reports/stock-value" monthly={monthly}>
                    <span className="mt-2 flex flex-col gap-1">
                      {d.stock.value.missingPrice > 0 && <Line label={t('missingPrice')} value={d.stock.value.missingPrice} tone="warning" />}
                    </span>
                  </Kpi>
                )}
                {d.stock && (
                  <Kpi
                    icon={<Package />}
                    tone={d.stock.critical ? 'warning' : 'neutral'}
                    label={t('critical')}
                    value={d.stock.critical}
                    href="/stock/materials?belowCritical=true"
                    monthly={monthly}
                  />
                )}
                {d.elevators && (
                  <Kpi icon={<ArrowUpDown />} label={t('elevatorsActive')} value={d.elevators.active} href="/elevators" monthly={monthly}>
                    <span className="mt-2 flex flex-col gap-1">
                      <Line label={t('elevatorsInstalling')} value={d.elevators.installing} />
                      <Line label={t('elevatorsArchived')} value={d.elevators.archived} />
                    </span>
                  </Kpi>
                )}
                {d.elevators && (
                  <Kpi
                    icon={<FileWarning />}
                    tone={d.elevators.uncovered ? 'warning' : 'neutral'}
                    label={t('elevatorsUncovered')}
                    value={d.elevators.uncovered}
                    href={drillHref(d.elevators.drill) ?? '/contracts/uncovered'}
                    monthly={monthly}
                  />
                )}
              </div>
            </Section>
          )}

          {d.staff && d.staff.items.length > 0 && (
            <Card className="min-w-0">
              <CardHeader icon={<Users />} title={t('staff')} description={t('staffHint')} />
              <ul className="divide-y divide-line md:hidden">
                {d.staff.items.map((s) => (
                  <li key={s.user.id} className="px-4 py-3 text-sm">
                    <p className="font-medium">{fullName(s.user)}</p>
                    <p className="mt-0.5 text-[13px] text-muted">
                      {t('staffLine', {
                        m: s.maintCompleted,
                        f: s.faultResolved,
                        arrival: minutes(s.avgArrivalMinutes),
                        leave: s.leaveDays,
                      })}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-canvas/60 text-xs">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 text-start font-medium text-muted">{t('col.person')}</th>
                      {(['maint', 'faults', 'arrival', 'unsigned', 'leave', 'elevators', 'onCall'] as const).map((k) => (
                        <th key={k} scope="col" className="px-3 py-2.5 text-end font-medium whitespace-nowrap text-muted">
                          {t(`col.${k}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.staff.items.map((s) => (
                      <tr key={s.user.id}>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap">{fullName(s.user)}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.maintCompleted}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.faultResolved}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{minutes(s.avgArrivalMinutes)}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.unsignedRate === null ? '—' : f.pct(Math.round(s.unsignedRate * 1000) / 10)}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.leaveDays}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.assignedElevators}</td>
                        <td className="px-3 py-2.5 text-end tabular-nums">{s.onCallWeeks}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {d.sms && (
            <Link href={drillHref(d.sms.drill) ?? '/messages'} className="flex min-h-11 items-center gap-2 text-sm text-muted hover:text-ink">
              <MessageSquareText className="size-4" aria-hidden />
              {t('sms', { messages: d.sms.messages, segments: d.sms.segments })}
            </Link>
          )}
          <p className="text-[12px] text-muted" data-testid="generated-at">
            {t('updatedAt', { time })}
          </p>
        </>
      )}
    </div>
  );
}

export default function DashboardReportPage() {
  return (
    <Suspense>
      <DashboardView />
    </Suspense>
  );
}

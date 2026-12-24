'use client';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { MonthBars, NoAccess, ReportsBack, ResponsiveList, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useMonthName, useReportFormat, type MaintenanceTrend } from '@/lib/reports';
import { useCan } from '@/lib/session';

/** Bakım tamamlama eğilimi: son 12 ay; imzasız, QR'sız ve binadan uzak oranları. Ay satırı o ayın bakım listesini açar. */
export default function MaintenanceTrendPage() {
  const t = useTranslations('reportPages.trend');
  const f = useReportFormat();
  const monthName = useMonthName();
  const can = useCan();
  const allowed = can('report.read') && can('maintenance.read');
  const q = useQuery({
    queryKey: ['reports', 'maintenance-trend'],
    queryFn: () => api<MaintenanceTrend>('/reports/maintenance-trend?months=12'),
    enabled: allowed,
  });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const rows = d ? [...d.items].reverse() : [];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<ClipboardCheck />} title={t('title')} description={t('description')} />
      </div>
      {!d ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <Card className="min-w-0">
            <CardHeader icon={<ClipboardCheck />} title={t('chart')} />
            <div className="p-4 sm:p-5">
              <MonthBars
                label={t('chart')}
                max={100}
                format={(v) => f.pct(v)}
                items={d.items.map((x) => ({ key: x.period, short: x.period.slice(5), value: x.rate, title: monthName(x.period) }))}
              />
            </div>
          </Card>
          <Card className="min-w-0">
            <ResponsiveList
              label={t('title')}
              cards={rows.map((r) => (
                <li key={r.period}>
                  <Link href={`/maintenance?period=${r.period}`} className="block px-4 py-3 text-sm active:bg-canvas">
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-medium capitalize">{monthName(r.period)}</span>
                      <span className="text-lg font-semibold tabular-nums">{f.pct(r.rate)}</span>
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {t('line', { completed: r.completed, total: r.total, unsigned: f.pct(r.unsignedRate), qr: f.pct(r.qrSkippedRate), far: f.pct(r.farRate) })}
                    </span>
                  </Link>
                </li>
              ))}
              table={
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-canvas/60 text-xs">
                    <tr>
                      <th scope="col" className={th}>{t('col.month')}</th>
                      <th scope="col" className={thEnd}>{t('col.total')}</th>
                      <th scope="col" className={thEnd}>{t('col.completed')}</th>
                      <th scope="col" className={thEnd}>{t('col.rate')}</th>
                      <th scope="col" className={thEnd}>{t('col.unsigned')}</th>
                      <th scope="col" className={thEnd}>{t('col.qr')}</th>
                      <th scope="col" className={thEnd}>{t('col.far')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={r.period} className="hover:bg-canvas/60">
                        <td className={td}>
                          <Link href={`/maintenance?period=${r.period}`} className="font-medium text-brand capitalize hover:underline">
                            {monthName(r.period)}
                          </Link>
                        </td>
                        <td className={tdEnd}>{r.total}</td>
                        <td className={tdEnd}>{r.completed}</td>
                        <td className={`${tdEnd} font-semibold`}>{f.pct(r.rate)}</td>
                        <td className={tdEnd}>{f.pct(r.unsignedRate)}</td>
                        <td className={tdEnd}>{f.pct(r.qrSkippedRate)}</td>
                        <td className={tdEnd}>{f.pct(r.farRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            />
          </Card>
        </>
      )}
    </div>
  );
}

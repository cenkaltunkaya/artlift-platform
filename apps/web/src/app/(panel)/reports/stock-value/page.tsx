'use client';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Package, Warehouse } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Bar, MonthBars, NoAccess, ReportsBack } from '@/components/reports/parts';
import { Badge, Card, CardHeader, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useMonthName, useReportFormat, type StockValue } from '@/lib/reports';
import { useCan } from '@/lib/session';

/** Stok değeri (B.1): depo depo ve firma toplamı, alış fiyatıyla; yalnız stok maliyet yetkisiyle. */
export default function StockValuePage() {
  const t = useTranslations('reportPages.stockValue');
  const tdt = useTranslations('stock.depotType');
  const f = useReportFormat();
  const monthName = useMonthName();
  const can = useCan();
  const allowed = can('report.read') && can('stock.view_cost');
  const q = useQuery({ queryKey: ['reports', 'stock-value'], queryFn: () => api<StockValue>('/reports/stock-value'), enabled: allowed });
  if (!allowed) return <NoAccess />;
  const d = q.data;
  const max = d ? Math.max(1, ...d.depots.map((x) => Number(x.value))) : 1;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<Package />} title={t('title')} description={t('description')} />
      </div>
      {!d ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <div className="col-span-2 grid lg:col-span-1">
              <StatTile icon={<Package />} label={t('total')} value={f.moneyShort(d.total)} />
            </div>
            <StatTile icon={<CircleAlert />} tone="warning" alert={d.missingPrice > 0} label={t('missingPrice')} value={d.missingPrice} />
            <StatTile icon={<CircleAlert />} tone="danger" label={t('critical')} value={d.critical} href="/stock/materials?belowCritical=true" />
          </div>
          <Card className="min-w-0">
            <CardHeader icon={<Warehouse />} title={t('byDepot')} />
            <ul className="divide-y divide-line">
              {d.depots.map((x) => (
                <li key={x.id}>
                  <Link href={`/stock/depots/${x.id}`} className="flex flex-col gap-1.5 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                    <span className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{x.name}</span>
                        <span className="block text-[12px] text-muted">{tdt.has(x.type as 'CENTRAL') ? tdt(x.type as 'CENTRAL') : x.type}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {x.missingPrice > 0 && <Badge tone="warning">{t('missingCount', { count: x.missingPrice })}</Badge>}
                        <span className="font-semibold tabular-nums">{f.money(x.value)}</span>
                      </span>
                    </span>
                    <Bar value={Number(x.value)} max={max} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          {d.history.length > 0 && (
            <Card className="min-w-0">
              <CardHeader title={t('history')} description={t('historyHint')} />
              <div className="p-4 sm:p-5">
                <MonthBars
                  label={t('history')}
                  format={(v) => f.moneyShort(v)}
                  items={d.history.map((h) => ({ key: h.month, short: h.month.slice(5), value: Number(h.value), title: monthName(h.month) }))}
                />
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

'use client';
import { REPORT_EXPORT_KEYS } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, History, Phone, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { NoAccess, ReportsBack, td, tdEnd, th, thEnd } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useReportParams, type DownloadRow } from '@/lib/reports';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';

const PDF_REPORTS = ['dashboard', 'attendance-summary', 'monthly-summary', 'scorecard', 'portal-documents', 'portal-contract'];

/** İndirme geçmişi (B.9): kim, ne zaman, hangi rapor, hangi süzgeçler, kaç satır, kişisel veri / maliyet sütunu, IP. */
function DownloadsView() {
  const t = useTranslations('reportPages.downloads');
  const tr = useTranslations('reports.exports');
  const tc = useTranslations('common');
  const d = useDate();
  const can = useCan();
  const { get, set } = useReportParams('/reports/downloads');
  const allowed = can('report.audit_exports');
  const filters = new URLSearchParams();
  for (const k of ['from', 'to', 'userId', 'report']) if (get(k)) filters.set(k, get(k));
  const list = useInfiniteQuery({
    queryKey: ['reports', 'downloads', filters.toString()],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams(filters);
      if (pageParam) p.set('cursor', pageParam);
      return api<{ items: DownloadRow[]; nextCursor: string | null }>(`/reports/downloads?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: allowed,
  });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: allowed });
  if (!allowed) return <NoAccess />;
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const reportName = (k: string) => (tr.has(k) ? tr(k) : t.has(`report.${k}`) ? t(`report.${k}`) : k);
  const filterText = (f: Record<string, unknown>) =>
    Object.entries(f)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(', ') || t('noFilters');
  const flags = (r: DownloadRow) => (
    <span className="flex flex-wrap gap-1">
      {r.personal && <Badge tone="warning" className="h-5 px-1.5">{t('personal')}</Badge>}
      {r.hasContact && (
        <Badge tone="warning" className="h-5 px-1.5">
          <Phone className="size-3" aria-hidden />
          {t('contact')}
        </Badge>
      )}
      {r.hasCost && (
        <Badge tone="danger" className="h-5 px-1.5">
          <Wallet className="size-3" aria-hidden />
          {t('cost')}
        </Badge>
      )}
      {r.async && <Badge className="h-5 px-1.5">{t('async')}</Badge>}
    </span>
  );
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<History />} title={t('title')} description={t('description')} />
      </div>
      <Card className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
        <Field label={t('from')}>{(id) => <Input id={id} type="date" value={get('from')} onChange={(e) => set({ from: e.target.value })} />}</Field>
        <Field label={t('to')}>{(id) => <Input id={id} type="date" value={get('to')} onChange={(e) => set({ to: e.target.value })} />}</Field>
        <Field label={t('user')}>
          {(id) => (
            <Select id={id} value={get('userId')} onChange={(e) => set({ userId: e.target.value })}>
              <option value="">{tc('all')}</option>
              {staff.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {fullName(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('reportLabel')}>
          {(id) => (
            <Select id={id} value={get('report')} onChange={(e) => set({ report: e.target.value })}>
              <option value="">{tc('all')}</option>
              {[...new Set([...REPORT_EXPORT_KEYS, ...PDF_REPORTS])].map((k) => (
                <option key={k} value={k}>
                  {reportName(k)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>
      <Card className="min-w-0">
        {!list.data ? (
          <Skeleton className="m-4 h-40" />
        ) : rows.length === 0 ? (
          <EmptyState icon={<History />} title={t('empty')} />
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden" aria-label={t('title')}>
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                  {r.format === 'pdf' ? <FileText className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden /> : <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{reportName(r.report)}</span>
                    <span className="block text-[0.8125rem] text-muted">
                      {r.user ? fullName(r.user) : '—'} · {d.dateTime(r.at)}
                      {r.rows !== null && ` · ${t('rows', { count: r.rows })}`}
                    </span>
                    <span className="block truncate text-xs text-muted">{filterText(r.filters)}</span>
                    <span className="mt-1 block">{flags(r)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-canvas/60 text-xs">
                  <tr>
                    <th scope="col" className={th}>{t('col.at')}</th>
                    <th scope="col" className={th}>{t('col.user')}</th>
                    <th scope="col" className={th}>{t('col.report')}</th>
                    <th scope="col" className={th}>{t('col.action')}</th>
                    <th scope="col" className={th}>{t('col.filters')}</th>
                    <th scope="col" className={thEnd}>{t('col.rows')}</th>
                    <th scope="col" className={th}>{t('col.flags')}</th>
                    <th scope="col" className={th}>{t('col.ip')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className={`${td} whitespace-nowrap`}>{d.dateTime(r.at)}</td>
                      <td className={`${td} whitespace-nowrap`}>{r.user ? fullName(r.user) : '—'}</td>
                      <td className={`${td} font-medium`}>{reportName(r.report)}</td>
                      <td className={`${td} whitespace-nowrap text-muted`}>{t(`action.${r.action.replace('report.', '') as 'export'}`)}</td>
                      <td className={`${td} max-w-64 truncate text-muted`} title={filterText(r.filters)}>
                        {filterText(r.filters)}
                      </td>
                      <td className={tdEnd}>{r.rows ?? '—'}</td>
                      <td className={td}>{flags(r)}</td>
                      <td className={`${td} font-mono text-xs text-muted`}>{r.ip ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {tc('loadMore')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function DownloadsPage() {
  return (
    <Suspense>
      <DownloadsView />
    </Suspense>
  );
}

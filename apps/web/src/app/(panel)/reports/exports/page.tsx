'use client';
import { REPORT_EXPORT_KEEP_DAYS } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Download, FolderDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { NoAccess, ReportsBack } from '@/components/reports/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { downloadFile, type ExportJob } from '@/lib/reports';
import { useCan } from '@/lib/session';

const TONE: Record<ExportJob['status'], 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  QUEUED: 'neutral',
  RUNNING: 'brand',
  READY: 'success',
  FAILED: 'danger',
  EXPIRED: 'warning',
};

/** Arka planda hazırlanan Excel dosyalarım: hazır olanlar 7 gün indirilebilir, sonra silinir. */
export default function MyExportsPage() {
  const t = useTranslations('reportPages.jobs');
  const tr = useTranslations('reports.exports');
  const d = useDate();
  const can = useCan();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const allowed = can('report.export');
  const q = useQuery({
    queryKey: ['reports', 'exports'],
    queryFn: () => api<{ items: ExportJob[] }>('/reports/exports'),
    enabled: allowed,
    // Hazırlanan iş varken ara ara yenilenir.
    refetchInterval: (query) => (query.state.data?.items.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 10_000 : false),
  });
  if (!allowed) return <NoAccess />;
  const get = async (j: ExportJob) => {
    setBusy(j.id);
    try {
      await downloadFile(`/api/v1/reports/exports/jobs/${j.id}/file`, j.fileName ?? `${j.reportKey}.xlsx`);
      void q.refetch();
    } catch (e) {
      toast.error(errorText(e));
      void q.refetch();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <div>
        <ReportsBack />
        <PageHeader icon={<FolderDown />} title={t('title')} description={t('description', { days: REPORT_EXPORT_KEEP_DAYS })} />
      </div>
      <Card className="min-w-0">
        {!q.data ? (
          <Skeleton className="m-4 h-32" />
        ) : q.data.items.length === 0 ? (
          <EmptyState icon={<FolderDown />} title={t('empty')} description={t('emptyHint')} />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.items.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{tr.has(j.reportKey) ? tr(j.reportKey) : j.reportKey}</span>
                  <span className="block text-[0.8125rem] text-muted">
                    {d.dateTime(j.createdAt)}
                    {j.rowCount !== null && ` · ${t('rows', { count: j.rowCount })}`}
                    {j.status === 'READY' && j.expiresAt && ` · ${t('expires', { date: d.date(j.expiresAt) })}`}
                  </span>
                </span>
                <Badge tone={TONE[j.status]}>{t(`status.${j.status}`)}</Badge>
                {j.status === 'READY' && (
                  <Button size="sm" loading={busy === j.id} onClick={() => get(j)}>
                    <Download className="size-4" aria-hidden />
                    {t('download')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

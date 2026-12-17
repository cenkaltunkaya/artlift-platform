'use client';
import { useQuery } from '@tanstack/react-query';
import { Clock, FileDown, Lock, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { ExportButton } from '@/components/reports/parts';
import { sharePdf } from '@/lib/account';
import { MonthPicker, useDuration, useMonthLabel } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import { thisMonth, type TimesheetSummaryList } from '@/lib/staff';

/** Aylık puantaj özeti (tüm personel) ve bitmiş ayın kilitlenmesi. Ücret hesaplanmaz. */
export default function TimesheetsPage() {
  const t = useTranslations('hr.timesheets');
  const can = useCan();
  const dur = useDuration();
  const monthLabel = useMonthLabel();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [month, setMonth] = useState(thisMonth);
  const [pdfBusy, setPdfBusy] = useState(false);
  // Aşama 13: mali müşavire puantaj PDF'i
  const pdf = async () => {
    setPdfBusy(true);
    try {
      await sharePdf(`/api/v1/attendance/summary/pdf?month=${month}`, `puantaj_${month}.pdf`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPdfBusy(false);
    }
  };
  const q = useQuery({
    queryKey: ['attendance', 'summary', month],
    queryFn: () => api<TimesheetSummaryList>(`/attendance/summary?month=${month}`),
  });
  const finished = month < thisMonth();
  const allLocked = q.data?.items.length ? q.data.items.every((i) => i.locked) : false;
  const lock = () =>
    confirm({
      title: t('lockTitle', { month: monthLabel(month) }),
      description: t('lockText'),
      confirmLabel: t('lock'),
      run: async () => {
        try {
          const r = await post<{ locked: number }>('/attendance/lock', { month });
          toast.success(t('lockedToast', { count: r.locked }));
          void q.refetch();
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <PageHeader
        icon={<Clock />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <MonthPicker month={month} onChange={setMonth} />
            <Button variant="secondary" loading={pdfBusy} disabled={!q.data?.items.length} onClick={pdf}>
              <FileDown className="size-4" aria-hidden />
              {t('pdf')}
            </Button>
            <ExportButton reportKey="attendance-summary" query={`month=${month}`} disabled={!q.data?.items.length} />
            {can('attendance.manage') && (
              <Button
                variant="secondary"
                disabled={!finished || allLocked}
                onClick={lock}
                title={!finished ? t('openMonth') : undefined}
              >
                <Lock className="size-4" aria-hidden />
                {allLocked ? t('locked') : t('lock')}
              </Button>
            )}
          </>
        }
      />
      <Card>
        {!q.data ? (
          <Skeleton className="m-4 h-40" />
        ) : !q.data.items.length ? (
          <EmptyState icon={<Clock />} title={t('empty')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="border-b border-line text-start text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">{t('person')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('worked')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('normal')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('overtime')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('holiday')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('callout')}</th>
                  <th className="px-3 py-2 text-end font-medium">{t('leaveDays')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((i) => (
                  <tr key={i.user.id} className="hover:bg-canvas">
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/staff/${i.user.id}?tab=timesheet`}
                        className="font-medium text-brand hover:underline"
                      >
                        {fullName(i.user)}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">{dur(i.summary.workedMinutes)}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums">{dur(i.summary.normalMinutes)}</td>
                    <td className="px-3 py-2.5 text-end tabular-nums">
                      {i.summary.overtimeMinutes ? dur(i.summary.overtimeMinutes) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">
                      {i.summary.holidayMinutes ? dur(i.summary.holidayMinutes) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">
                      {i.summary.calloutMinutes ? dur(i.summary.calloutMinutes) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-end tabular-nums">{i.summary.leaveDays || '—'}</td>
                    <td className="px-4 py-2.5 text-end">
                      <span className="inline-flex gap-1">
                        {i.locked && (
                          <Badge>
                            <Lock className="size-3" aria-hidden />
                            {t('lockedShort')}
                          </Badge>
                        )}
                        {i.warnings.length > 0 && (
                          <Badge tone="warning">
                            <TriangleAlert className="size-3" aria-hidden />
                            {i.warnings.length}
                          </Badge>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-muted">{t('legalNote')}</p>
    </div>
  );
}

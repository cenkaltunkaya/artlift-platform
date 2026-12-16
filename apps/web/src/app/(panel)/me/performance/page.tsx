'use client';
import type { PerformancePeriod } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { MonthPicker } from '@/components/staff/parts';
import { MetricsView, PeriodPicker, RecordsDialog } from '@/components/staff/performance';
import { Alert, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import { thisMonth, type MyPerformance } from '@/lib/staff';

/**
 * Performansım: yalnızca kendi sayılarım ve isimsiz firma ortalaması (puan ve sıralama yok).
 * Ekip küçükse ortalama gösterilmez (başkasının sayısı çıkarılamasın).
 */
export default function MyPerformancePage() {
  const t = useTranslations('hr.performance');
  const tm = useTranslations('hr.me');
  const me = useMe();
  const [period, setPeriod] = useState<PerformancePeriod>('MONTH');
  const [month, setMonth] = useState(thisMonth);
  const [metric, setMetric] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['performance', 'me', period, month],
    queryFn: () => api<MyPerformance>(`/me/performance?period=${period}&month=${month}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<BarChart3 />} title={t('mineTitle')} description={t('mineHint')} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <PeriodPicker period={period} onChange={setPeriod} />
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      {q.data ? (
        <>
          {q.data.companyAverage ? (
            <Alert tone="brand">
              <span className="flex items-center gap-2">
                <Users className="size-4 shrink-0" aria-hidden />
                {t('averageNote', { count: q.data.companyAverageCount })}
              </span>
            </Alert>
          ) : (
            <Alert tone="warning">{t('averageHidden')}</Alert>
          )}
          <MetricsView
            metrics={q.data.metrics}
            context={q.data.context}
            average={q.data.companyAverage}
            onOpen={setMetric}
          />
        </>
      ) : (
        <Skeleton className="h-96" />
      )}
      <RecordsDialog
        userId={me.user.id}
        metric={metric}
        period={period}
        month={month}
        office={false}
        onClose={() => setMetric(null)}
      />
    </div>
  );
}

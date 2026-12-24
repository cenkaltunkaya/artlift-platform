'use client';
import { useQuery } from '@tanstack/react-query';
import { FileDown, Gauge } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { NoAccess } from '@/components/reports/parts';
import { pickScorecardPeriod, PortalScorecardView, ScorecardPeriodSelect, type PortalScorecard } from '@/components/reports/scorecard';
import { PdfButton } from '@/components/pdf-actions';
import { Field, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

/**
 * Portal: bina yöneticisine performans karnesi (Ar-Ge tur 9). Yalnız yöneticinin kendi binalarındaki asansörler;
 * görevli ve sakin bu sayfayı görmez (sunucu 403). Para ve maliyet yoktur.
 */
function PortalScorecard() {
  const t = useTranslations('reports.scorecard');
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const allowed = can('portal.report_monthly');
  const customers = useQuery({
    queryKey: ['portal', 'scorecard', 'customers'],
    queryFn: () => api<{ id: string; name: string }[]>('/portal/reports/scorecard/customers'),
    enabled: allowed,
  });
  const list = customers.data ?? [];
  const customerId = params.get('customerId') || list[0]?.id || '';
  const period = pickScorecardPeriod(params.get('period'));
  const setParam = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    router.replace(`/portal/reports/scorecard?${p}`, { scroll: false });
  };
  const query = new URLSearchParams({ period, ...(customerId ? { customerId } : {}) }).toString();
  const q = useQuery({
    queryKey: ['portal', 'scorecard', customerId, period],
    queryFn: () => api<PortalScorecard>(`/portal/reports/scorecard?${query}`),
    enabled: allowed && !!customerId,
    retry: false,
  });
  if (!allowed) return <NoAccess />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<Gauge />}
        title={t('title')}
        description={t('portalDescription')}
        actions={<PdfButton variant="primary" url={`/api/v1/portal/reports/scorecard/pdf?${query}`} filename={`karne_${period}.pdf`} label={t('pdf')} disabled={!q.data} icon={<FileDown className="size-4" aria-hidden />} />}
      />
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        {list.length > 1 ? (
          <Field label={t('customer')} className="sm:w-80">
            {(id) => (
              <Select id={id} value={customerId} onChange={(e) => setParam({ customerId: e.target.value })}>
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <p className="font-medium">{list[0]?.name}</p>
        )}
        <Field label={t('period')} className="sm:w-56">
          {(id) => <ScorecardPeriodSelect id={id} value={period} onChange={(p) => setParam({ period: p })} />}
        </Field>
      </Card>
      {customers.data && !customerId ? (
        <Card>
          <EmptyState icon={<Gauge />} title={t('empty')} />
        </Card>
      ) : !q.data ? (
        q.isError ? (
          <Card>
            <EmptyState icon={<Gauge />} title={t('notAvailable')} />
          </Card>
        ) : (
          <Skeleton className="h-64" />
        )
      ) : (
        <Card className="p-4 sm:p-5">
          <PortalScorecardView data={q.data} />
        </Card>
      )}
    </div>
  );
}

export default function PortalScorecardPage() {
  return (
    <Suspense>
      <PortalScorecard />
    </Suspense>
  );
}

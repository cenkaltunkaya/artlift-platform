'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, FileDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { MonthlySummaryView } from '@/components/reports/monthly-summary';
import { NoAccess } from '@/components/reports/parts';
import { MonthPicker } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { sharePdf } from '@/lib/account';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { PortalHome } from '@/lib/portal';
import { useMonthName, type MonthlySummary } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { shiftMonth, thisMonth } from '@/lib/staff';

/**
 * Portal: bina yöneticisine aylık bakım özeti (B.8). Ay seçilir, PDF indirilir. Fiyat, borç, maliyet ve iç not yoktur.
 * Görevli ve sakin bu sayfayı görmez (sunucu 403/404).
 */
function PortalMonthly() {
  const t = useTranslations('reportPages.monthly');
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const errorText = useErrorText();
  const monthName = useMonthName();
  const [busy, setBusy] = useState(false);
  const allowed = can('portal.report_monthly');
  const home = useQuery({ queryKey: ['portal', 'home'], queryFn: () => api<PortalHome>('/portal/home'), enabled: allowed });
  const buildings = home.data?.buildings ?? [];
  const buildingId = params.get('buildingId') || buildings[0]?.id || '';
  const raw = params.get('month') ?? '';
  // Varsayılan: geçen ay (tamamlanmış ay); yönetici bu ayı da seçebilir.
  const month = /^\d{4}-\d{2}$/.test(raw) ? raw : shiftMonth(thisMonth(), -1);
  const setParam = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    if (!p.get('buildingId') && buildingId) p.set('buildingId', buildingId);
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    router.replace(`/portal/reports/monthly?${p}`, { scroll: false });
  };
  const q = useQuery({
    queryKey: ['portal', 'monthly', buildingId, month],
    queryFn: () => api<MonthlySummary>(`/portal/reports/monthly?buildingId=${buildingId}&month=${month}`),
    enabled: allowed && !!buildingId,
    retry: false,
  });
  if (!allowed) return <NoAccess />;
  const pdf = async () => {
    setBusy(true);
    try {
      await sharePdf(`/api/v1/portal/reports/monthly/pdf?buildingId=${buildingId}&month=${month}`, `aylik-ozet_${month}.pdf`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<CalendarCheck />}
        title={t('title')}
        description={t('portalDescription')}
        actions={
          <Button loading={busy} disabled={!q.data} onClick={pdf}>
            <FileDown className="size-4" aria-hidden />
            {t('pdf')}
          </Button>
        }
      />
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        {buildings.length > 1 ? (
          <Field label={t('building')} className="sm:w-80">
            {(id) => (
              <Select id={id} value={buildingId} onChange={(e) => setParam({ buildingId: e.target.value })}>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <p className="font-medium">{buildings[0]?.name}</p>
        )}
        <MonthPicker month={month} onChange={(m) => setParam({ month: m })} />
      </Card>
      {home.data && !buildingId ? (
        <Card>
          <EmptyState icon={<CalendarCheck />} title={t('noBuildings')} />
        </Card>
      ) : !q.data ? (
        q.isError ? (
          <Card>
            <EmptyState icon={<CalendarCheck />} title={t('notAvailable')} />
          </Card>
        ) : (
          <Skeleton className="h-64" />
        )
      ) : (
        <>
          <h2 className="sr-only">{monthName(month)}</h2>
          <MonthlySummaryView data={q.data} portal />
        </>
      )}
    </div>
  );
}

export default function PortalMonthlyPage() {
  return (
    <Suspense>
      <PortalMonthly />
    </Suspense>
  );
}

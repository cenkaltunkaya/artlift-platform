'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, FileDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { MonthlySummaryView } from '@/components/reports/monthly-summary';
import { NoAccess } from '@/components/reports/parts';
import { MonthPicker } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { PortalHome } from '@/lib/portal';
import { useMonthName, type MonthlySummary } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { shiftMonth, thisMonth } from '@/lib/staff';
import { PdfButton } from '@/components/pdf-actions';

/** O ay için hiç kayıt yok mu (bakım planı, yapılan bakım ve arıza yok): hizmetin başlamadığı ay. */
const isBlank = (d: MonthlySummary) => d.elevators.every((e) => !e.maintenance && e.maintenanceStatus === null && e.faults.length === 0);

/**
 * Portal: bina yöneticisine aylık bakım özeti (B.8). Ay seçilir, PDF indirilir. Fiyat, borç, maliyet ve iç not yoktur.
 * Görevli ve sakin bu sayfayı görmez (sunucu 403/404).
 */
function PortalMonthly() {
  const t = useTranslations('reportPages.monthly');
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const monthName = useMonthName();
  const allowed = can('portal.report_monthly');
  const home = useQuery({ queryKey: ['portal', 'home'], queryFn: () => api<PortalHome>('/portal/home'), enabled: allowed });
  const buildings = home.data?.buildings ?? [];
  const buildingId = params.get('buildingId') || buildings[0]?.id || '';
  const raw = params.get('month') ?? '';
  // Varsayılan: geçen ay (tamamlanmış ay). ekran-portal-08 (24.12.2026 denetim): geçen ayda hiç kayıt yoksa (yeni müşteri)
  // içinde bulunulan ay açılır; "Bu ay" kısayolu her zaman durur.
  const picked = /^\d{4}-\d{2}$/.test(raw) ? raw : null;
  const current = thisMonth();
  const previous = shiftMonth(current, -1);
  const fetchMonth = (m: string) => api<MonthlySummary>(`/portal/reports/monthly?buildingId=${buildingId}&month=${m}`);
  const probe = useQuery({ queryKey: ['portal', 'monthly', buildingId, previous], queryFn: () => fetchMonth(previous), enabled: allowed && !!buildingId && !picked, retry: false });
  const month = picked ?? (probe.isFetched && (!probe.data || isBlank(probe.data)) ? current : previous);
  const setParam = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    if (!p.get('buildingId') && buildingId) p.set('buildingId', buildingId);
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    router.replace(`/portal/reports/monthly?${p}`, { scroll: false });
  };
  const q = useQuery({
    queryKey: ['portal', 'monthly', buildingId, month],
    queryFn: () => fetchMonth(month),
    enabled: allowed && !!buildingId && (!!picked || probe.isFetched),
    retry: false,
  });
  if (!allowed) return <NoAccess />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<CalendarCheck />}
        title={t('title')}
        description={t('portalDescription')}
        actions={
          <PdfButton variant="primary" url={`/api/v1/portal/reports/monthly/pdf?buildingId=${buildingId}&month=${month}`} filename={`aylik-ozet_${month}.pdf`} label={t('pdf')} disabled={!q.data} icon={<FileDown className="size-4" aria-hidden />} />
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
        <div className="flex flex-wrap items-center gap-2">
          {month !== current && (
            <Button variant="secondary" className="h-11" onClick={() => setParam({ month: current })}>
              {t('thisMonth')}
            </Button>
          )}
          <MonthPicker month={month} onChange={(m) => setParam({ month: m })} />
        </div>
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
      ) : month < current && isBlank(q.data) ? (
        // Hizmet başlamadan önceki ay: "bakım yapılmadı" denmez.
        <Card>
          <EmptyState icon={<CalendarCheck />} title={t('noService', { month: monthName(month) })} description={t('noServiceText')} />
        </Card>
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

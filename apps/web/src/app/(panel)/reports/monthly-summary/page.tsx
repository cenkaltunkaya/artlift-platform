'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, FileDown, Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { MonthlySummaryView } from '@/components/reports/monthly-summary';
import { NoAccess } from '@/components/reports/parts';
import { BackLink } from '@/components/registry/back-link';
import { MonthPicker } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { sharePdf } from '@/lib/account';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useMonthName, type MonthlySummary } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { thisMonth } from '@/lib/staff';
import type { Page } from '@/lib/types';

/**
 * Ofis: binanın aylık bakım özeti önizlemesi (bina kartından açılır), PDF ve "E-postayla gönder" (bina yöneticisine,
 * portal bağlantısıyla; Aşama 11 e-posta kuralları). Yöneticinin portalda gördüğüyle aynı içerik; fiyat ve borç yok.
 */
function OfficeMonthly() {
  const t = useTranslations('reportPages.monthly');
  const tm = useTranslations('messages');
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const errorText = useErrorText();
  const monthName = useMonthName();
  const buildingId = params.get('buildingId') ?? '';
  const raw = params.get('month') ?? '';
  const month = /^\d{4}-\d{2}$/.test(raw) ? raw : thisMonth();
  const [busy, setBusy] = useState<'pdf' | 'email' | null>(null);
  const allowed = can('report.read') && can('building.read') && can('maintenance.read');
  const setParam = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    router.replace(`/reports/monthly-summary?${p}`, { scroll: false });
  };
  const buildings = useQuery({
    queryKey: ['buildings', 'pick-all'],
    queryFn: () => api<Page<{ id: string; name: string }>>('/buildings?limit=200'),
    enabled: allowed,
    staleTime: 60_000,
  });
  const q = useQuery({
    queryKey: ['reports', 'monthly-summary', buildingId, month],
    queryFn: () => api<MonthlySummary>(`/reports/monthly-summary?buildingId=${buildingId}&month=${month}`),
    enabled: allowed && !!buildingId,
  });
  if (!allowed) return <NoAccess />;
  const query = `buildingId=${buildingId}&month=${month}`;
  const pdf = async () => {
    setBusy('pdf');
    try {
      await sharePdf(`/api/v1/reports/monthly-summary/pdf?${query}`, `aylik-ozet_${month}.pdf`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const email = async () => {
    setBusy('email');
    try {
      const r = await post<{ status: string; skipReason: string | null }>('/reports/monthly-summary/email', { buildingId, month });
      if (r.status === 'SKIPPED')
        toast.warning(t('emailSkipped', { reason: r.skipReason && tm.has(`skip.${r.skipReason}`) ? tm(`skip.${r.skipReason}`) : '—' }));
      else toast.success(t('emailQueued'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <div>
        {buildingId && <BackLink href={`/buildings/${buildingId}`}>{t('backBuilding')}</BackLink>}
        <PageHeader
          icon={<CalendarCheck />}
          title={t('title')}
          description={q.data ? `${q.data.building.name} · ${q.data.building.customer.name}` : t('officeDescription')}
          actions={
            buildingId ? (
              <>
                <Button variant="secondary" loading={busy === 'pdf'} disabled={!q.data} onClick={pdf}>
                  <FileDown className="size-4" aria-hidden />
                  {t('pdf')}
                </Button>
                <Button loading={busy === 'email'} disabled={!q.data} onClick={email}>
                  <Mail className="size-4" aria-hidden />
                  {t('email')}
                </Button>
              </>
            ) : undefined
          }
        />
      </div>
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        <Field label={t('building')} className="sm:w-80">
          {(id) => (
            <Select id={id} value={buildingId} onChange={(e) => setParam({ buildingId: e.target.value })}>
              <option value="">{t('pickBuilding')}</option>
              {buildings.data?.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <MonthPicker month={month} onChange={(m) => setParam({ month: m })} />
      </Card>
      <p className="text-sm text-muted">{t('privacy')}</p>
      {!buildingId ? (
        <Card>
          <EmptyState icon={<CalendarCheck />} title={t('pickBuilding')} />
        </Card>
      ) : !q.data ? (
        q.isError ? <p className="text-sm text-danger">{errorText(q.error)}</p> : <Skeleton className="h-64" />
      ) : (
        <>
          <h2 className="sr-only">{monthName(month)}</h2>
          <MonthlySummaryView data={q.data} portal={false} />
        </>
      )}
    </div>
  );
}

export default function OfficeMonthlyPage() {
  return (
    <Suspense>
      <OfficeMonthly />
    </Suspense>
  );
}

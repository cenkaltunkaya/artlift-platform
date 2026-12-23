'use client';
import { useQuery } from '@tanstack/react-query';
import { FileDown, Gauge } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { SCORECARD_PERIODS, splitMinutes, type LabelStatus, type ScorecardMetrics, type ScorecardPeriod } from '@artlift/shared';
import { LabelStatusBadge } from '@/components/inspections/badges';
import { LabelBadge } from '@/components/registry/label-badge';
import { PdfButton } from '@/components/pdf-actions';
import { useAccordionItem } from '@/components/ui/accordion';
import { Select } from '@/components/ui/field';
import { Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import type { Elevator } from '@/lib/types';

/** Sunucunun karne yanıtı (Ar-Ge tur 9). Para, maliyet, iç not ve teknisyen bilgisi yoktur. */
export type ScorecardElevator = ScorecardMetrics & {
  id: string;
  code: string;
  name: string;
  building: { id: string; name: string };
  label: { color: Elevator['labelColor']; validUntil: string | null; status: LabelStatus };
};
export type Scorecard = {
  customer: { id: string; name: string };
  period: { key: ScorecardPeriod; from: string; to: string };
  generatedAt: string;
  targets: { trappedMinutes: number; urgentMinutes: number; normalMinutes: number };
  totals: ScorecardMetrics & { elevators: number; labels: Record<LabelStatus, number> };
  elevators: ScorecardElevator[];
};

export const pickScorecardPeriod = (v: string | null | undefined): ScorecardPeriod =>
  (SCORECARD_PERIODS as readonly string[]).includes(v ?? '') ? (v as ScorecardPeriod) : '12m';

function useFmt() {
  const t = useTranslations('reports.scorecard');
  const locale = useLocale();
  const nf = (digits: number) => new Intl.NumberFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { maximumFractionDigits: digits });
  return {
    pct: (v: number | null, digits = 1) => (v === null ? '—' : `%${nf(digits).format(v)}`),
    dur: (m: number | null) => {
      if (m === null) return '—';
      const x = splitMinutes(m);
      return x.hours ? t('hoursMinutes', { h: x.hours, m: x.minutes }) : t('minutes', { m: x.minutes });
    },
    of: (n: number, d: number) => t('ofCount', { n, d }),
    rating: (v: number | null) => (v === null ? '—' : new Intl.NumberFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v)),
  };
}

export function ScorecardPeriodSelect({ value, onChange, id }: { value: ScorecardPeriod; onChange: (p: ScorecardPeriod) => void; id?: string }) {
  const t = useTranslations('reports.scorecard');
  return (
    <Select id={id} aria-label={id ? undefined : t('period')} value={value} onChange={(e) => onChange(pickScorecardPeriod(e.target.value))} className="w-auto">
      {SCORECARD_PERIODS.map((p) => (
        <option key={p} value={p}>
          {t(`periods.${p}`)}
        </option>
      ))}
    </Select>
  );
}

/** Karne gövdesi: özet kutuları + asansör tablosu. Panel ve portal aynı görünümü kullanır. */
export function ScorecardView({ data }: { data: Scorecard }) {
  const t = useTranslations('reports.scorecard');
  const day = useDay();
  const f = useFmt();
  const T = data.totals;
  if (!data.elevators.length) return <EmptyState icon={<Gauge />} title={t('empty')} />;
  const tiles = [
    { label: t('uptime'), value: f.pct(T.uptimePercent, 2), hint: `${t('downtime')}: ${f.dur(T.downtimeMinutes)}` },
    { label: t('faults'), value: String(T.faults), hint: T.userErrorFaults ? `${t('userError')}: ${T.userErrorFaults}` : undefined },
    { label: t('avgArrival'), value: f.dur(T.avgArrivalMinutes) },
    { label: t('targetRate'), value: f.pct(T.targetPercent), hint: f.of(T.targetOnTime, T.targetMeasured) },
    { label: t('trapped'), value: String(T.trappedFaults), hint: T.trappedArrivals ? `${t('avgRescue')}: ${f.dur(T.avgTrappedArrivalMinutes)}` : undefined },
    {
      label: t('maintenanceOnTime'),
      value: f.pct(T.maintenanceOnTimePercent),
      hint: [f.of(T.maintenanceOnTime, T.maintenanceDue), T.maintenancePending ? t('pendingMaintenance', { count: T.maintenancePending }) : ''].filter(Boolean).join(' · '),
    },
    { label: t('signedForms'), value: f.pct(T.signedPercent), hint: f.of(T.signedForms, T.forms) },
    { label: t('photoForms'), value: f.pct(T.photoPercent), hint: f.of(T.photoForms, T.forms) },
    // Ar-Ge tur 11: memnuniyet anketi (ortalama puan / 5, yanıt sayısı)
    { label: t('survey'), value: T.surveyResponses ? `${f.rating(T.avgSurveyRating)} / 5` : '—', hint: T.surveyResponses ? t('surveyResponses', { n: T.surveyResponses }) : t('surveyNone') },
  ];
  return (
    <div className="flex flex-col gap-4" data-testid="scorecard">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tiles.map((x) => (
          <div key={x.label} className="rounded-lg border border-line p-3">
            <dt className="text-[12px] leading-tight text-muted">{x.label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{x.value}</dd>
            {x.hint && <dd className="text-[12px] text-muted tabular-nums">{x.hint}</dd>}
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <caption className="sr-only">{t('byElevator')}</caption>
          <thead className="text-start text-[12px] text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pe-3 text-start font-medium">{t('elevator')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('uptimeShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('faultsShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('avgArrivalShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('targetShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('maintenanceShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('signedShort')}</th>
              <th className="py-2 pe-3 text-end font-medium">{t('surveyShort')}</th>
              <th className="py-2 text-start font-medium">{t('labelShort')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {data.elevators.map((e) => (
              <tr key={e.id}>
                <td className="py-2 pe-3">
                  <span className="font-medium">{e.name}</span> <span className="text-muted">({e.code})</span>
                  <span className="block text-[12px] text-muted">{e.building.name}</span>
                </td>
                <td className="py-2 pe-3 text-end">{f.pct(e.uptimePercent, 2)}</td>
                <td className="py-2 pe-3 text-end">{e.faults}</td>
                <td className="py-2 pe-3 text-end">{f.dur(e.avgArrivalMinutes)}</td>
                <td className="py-2 pe-3 text-end">{f.pct(e.targetPercent)}</td>
                <td className="py-2 pe-3 text-end">{f.pct(e.maintenanceOnTimePercent)}</td>
                <td className="py-2 pe-3 text-end">{f.pct(e.signedPercent)}</td>
                <td className="py-2 pe-3 text-end">{e.surveyResponses ? `${f.rating(e.avgSurveyRating)} (${e.surveyResponses})` : '—'}</td>
                <td className="py-2">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <LabelBadge color={e.label.color} validUntil={e.label.validUntil} />
                    {e.label.status !== 'NONE' && <LabelStatusBadge status={e.label.status} />}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted">
        {day(data.period.from)} – {day(data.period.to)} · {t('definitions', { trapped: data.targets.trappedMinutes, urgent: data.targets.urgentMinutes, normal: data.targets.normalMinutes })}
      </p>
    </div>
  );
}

/** Cari ayrıntısında "Performans karnesi" bölümü (akordeon). Veri yalnız bölüm açıkken (ya da geniş ekranda) istenir. */
export function CustomerScorecardCard({ customerId, customerName }: { customerId: string; customerName: string }) {
  const t = useTranslations('reports.scorecard');
  const acc = useAccordionItem();
  const [period, setPeriod] = useState<ScorecardPeriod>('12m');
  const q = useQuery({
    queryKey: ['scorecard', customerId, period],
    queryFn: () => api<Scorecard>(`/customers/${customerId}/scorecard?period=${period}`),
    enabled: !acc || acc.open,
    retry: false,
  });
  return (
    <Card>
      <CardHeader
        icon={<Gauge />}
        title={t('title')}
        description={t('description')}
        summary={t(`periods.${period}`)}
        // Telefonda bölüm kapalıyken dönem kutusu başlığa dokunuşu yakalayıp açılmayı engelliyordu: kapalıyken gizli.
        actions={
          acc && !acc.open ? undefined : (
          <span className="flex flex-wrap items-center gap-2">
            <ScorecardPeriodSelect value={period} onChange={setPeriod} />
            <PdfButton
              size="sm"
              url={`/api/v1/customers/${customerId}/scorecard/pdf?period=${period}`}
              filename={`karne_${customerName.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40)}_${period}.pdf`}
              label={t('pdf')}
              disabled={!q.data}
              icon={<FileDown className="size-4" aria-hidden />}
            />
          </span>
          )
        }
      />
      <div className="p-4 sm:p-5">{q.data ? <ScorecardView data={q.data} /> : q.isError ? <EmptyState icon={<Gauge />} title={t('notAvailable')} /> : <Skeleton className="h-40" />}</div>
    </Card>
  );
}

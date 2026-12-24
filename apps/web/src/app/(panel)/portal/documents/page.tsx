'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, FileArchive, FileText, FolderOpen, Paperclip, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { PORTAL_DOCUMENT_KINDS, PORTAL_DOCUMENT_YEARS, istanbulDate, type LabelColor, type LabelStatus, type PortalDocumentKind, type ScorecardPeriod } from '@artlift/shared';
import { useMoney } from '@/components/account/parts';
import { ColorName, LabelStatusBadge } from '@/components/inspections/badges';
import { PdfButton } from '@/components/pdf-actions';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, fetchFile } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fileNameFromDisposition } from '@/lib/content-disposition';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { portalInspectionFileUrl } from '@/lib/inspections';
import { useMonthName } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { MediaLink } from '@/components/ui/media-viewer';

type Elevator = { id: string; name: string; code: string; building: string };
type Docs = {
  year: number;
  header: { elevators: (Elevator & { nextMaintenance: { date: string | null; period: string } | null; label: { color: LabelColor; validUntil: string | null; status: LabelStatus } })[] };
  maintenance: { id: string; number: string | null; period: string; completedAt: string; elevator: Elevator }[];
  faults: { id: string; number: string; trapped: boolean; resolvedAt: string; elevator: Elevator }[];
  receipts?: {
    statements: { customerId: string; customer: string; from: string; to: string }[];
    payments: { id: string; number: string; paidOn: string; amount: string | null; currency: string; method: string; status: 'ACTIVE' | 'REVERSED'; customer: string }[];
  };
  inspections?: { id: string; number: string; inspectedOn: string | null; bodyName: string; reportNo: string; labelColor: LabelColor; validUntil: string | null; elevator: Elevator; files: { id: string; name: string; mime: string }[] }[];
  contracts?: { id: string; number: string; status: 'ACTIVE' | 'EXPIRED' | 'TERMINATED'; startDate: string; endDate: string; customer: { id: string; name: string } }[];
  scorecards?: { cards: { customerId: string; customer: string; period: ScorecardPeriod }[]; monthly: { buildingId: string; building: string; month: string }[] };
};

const isKind = (v: string | null): v is PortalDocumentKind => !!v && (PORTAL_DOCUMENT_KINDS as readonly string[]).includes(v);

/**
 * Belge satırı: başlık, alt bilgi, sağda düğme. Satırın tamamı dokunulur (ekran-portal-12): düğmenin dokunma alanı
 * `after:` ile satırı kaplar; telefonda belge ara menü olmadan doğrudan açılır.
 */
const ROW_HIT = 'static after:absolute after:inset-0 after:content-[\'\']';
function Row({ title, meta, action }: { title: ReactNode; meta?: ReactNode; action: ReactNode }) {
  return (
    <li className="relative flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
      <FileText className="size-5 shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium break-words">{title}</span>
        {meta && <span className="mt-0.5 block text-[0.8125rem] text-muted">{meta}</span>}
      </span>
      <span className="shrink-0">{action}</span>
    </li>
  );
}

/**
 * Portal "Belgelerim" (Ar-Ge tur 11; docs/01 "Belgelerim:" maddeleri). Kişinin göremediği tür sunucudan hiç gelmez;
 * sekme yalnız gelen türler için çıkar. Her satırdaki PDF'i mevcut portal uçları verir (yetkiyi onlar da denetler).
 */
function PortalDocuments() {
  const t = useTranslations('portalDocuments');
  const tSc = useTranslations('reports.scorecard');
  const tAcc = useTranslations('account');
  const can = useCan();
  const d = useDate();
  const money = useMoney();
  const monthName = useMonthName();
  const errorText = useErrorText();
  const params = useSearchParams();
  const router = useRouter();
  const thisYear = Number(istanbulDate().slice(0, 4));
  const years = Array.from({ length: PORTAL_DOCUMENT_YEARS }, (_, i) => thisYear - i);
  const yearParam = Number(params.get('year'));
  const year = years.includes(yearParam) ? yearParam : thisYear;
  const set = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    router.replace(`/portal/documents?${p}`, { scroll: false });
  };
  const q = useQuery({ queryKey: ['portal', 'documents', year], queryFn: () => api<Docs>(`/portal/documents?year=${year}`), enabled: can('portal.read') });
  const [zipping, setZipping] = useState(false);

  const data = q.data;
  const counts: Partial<Record<PortalDocumentKind, number>> = data
    ? {
        ...(data.contracts ? { contracts: data.contracts.length } : {}),
        ...(data.inspections ? { inspections: data.inspections.reduce((n, i) => n + i.files.length, 0) } : {}),
        maintenance: data.maintenance.length,
        faults: data.faults.length,
        ...(data.receipts ? { receipts: data.receipts.statements.length + data.receipts.payments.length } : {}),
        ...(data.scorecards ? { scorecards: data.scorecards.cards.length + data.scorecards.monthly.length } : {}),
      }
    : {};
  const kinds = PORTAL_DOCUMENT_KINDS.filter((k) => counts[k] !== undefined);
  const wanted = params.get('tab');
  const tab: PortalDocumentKind | undefined = isKind(wanted) && kinds.includes(wanted) ? wanted : (kinds.find((k) => (counts[k] ?? 0) > 0) ?? kinds[0]);
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);

  const downloadAll = async () => {
    setZipping(true);
    try {
      const res = await fetchFile(`/api/v1/portal/documents/archive?year=${year}`);
      const name = fileNameFromDisposition(res.headers.get('content-disposition'), `belgeler-${year}.zip`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      toast.success(t('zipDone'));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setZipping(false);
    }
  };

  // ekran-portal-07: planlanan gün geçmişse tarih "sonraki bakım" diye basılmaz; gecikme açıkça söylenir.
  const today = istanbulDate();
  const nextText = (n: Docs['header']['elevators'][number]['nextMaintenance']) =>
    !n ? (
      t('notPlanned')
    ) : n.date && n.date < today ? (
      <span data-testid="maintenance-overdue" className="text-warning">
        {t('overdue', { date: d.date(n.date) })}
      </span>
    ) : !n.date && n.period < today.slice(0, 7) ? (
      <span data-testid="maintenance-overdue" className="text-warning">
        {t('overdueMonth', { month: monthName(n.period) })}
      </span>
    ) : n.date ? (
      d.date(n.date)
    ) : (
      monthName(n.period)
    );
  const header = data?.header.elevators ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<FolderOpen />}
        title={t('title')}
        description={t('description')}
        actions={
          <Button variant="primary" loading={zipping} disabled={!data || total === 0} onClick={downloadAll}>
            <FileArchive className="size-4" aria-hidden />
            {t('downloadAll', { year })}
          </Button>
        }
      />

      {header.length > 0 && (
        <Card className="p-4 sm:p-5">
          {header.length === 1 ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div className="flex items-center gap-2 text-sm">
                <CalendarClock className="size-4 shrink-0 text-muted" aria-hidden />
                <dt className="text-muted">{t('nextMaintenance')}</dt>
                <dd className="font-medium">{nextText(header[0]!.nextMaintenance)}</dd>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Tag className="size-4 shrink-0 text-muted" aria-hidden />
                <dt className="text-muted">{t('labelValid')}</dt>
                <dd className="flex flex-wrap items-center gap-2 font-medium">
                  {header[0]!.label.validUntil ? d.date(header[0]!.label.validUntil) : t('noLabel')}
                  <LabelStatusBadge status={header[0]!.label.status} />
                </dd>
              </div>
            </dl>
          ) : (
            <ul className="divide-y divide-line" aria-label={t('headerList')}>
              {header.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 py-2 text-sm first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4">
                  <span className="min-w-0 font-medium sm:w-56 sm:truncate">
                    {e.name} <span className="text-[0.8125rem] font-normal text-muted">· {e.building}</span>
                  </span>
                  <span className="text-muted">
                    {t('nextMaintenance')} <span className="font-medium text-ink">{nextText(e.nextMaintenance)}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-muted">
                    {t('labelValid')} <span className="font-medium text-ink">{e.label.validUntil ? d.date(e.label.validUntil) : t('noLabel')}</span>
                    <LabelStatusBadge status={e.label.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card className="min-w-0">
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-end sm:justify-between">
          <div role="tablist" aria-label={t('kinds')} className="flex gap-1 overflow-x-auto rounded-lg bg-canvas p-1">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => set({ tab: k })}
                className={cn('h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap', tab === k ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                {t(`kind.${k}`)} <span className="text-xs text-muted">{counts[k]}</span>
              </button>
            ))}
          </div>
          <Field label={t('year')} className="sm:w-36">
            {(id) => (
              <Select id={id} value={String(year)} onChange={(e) => set({ year: e.target.value })}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {!data ? (
          q.isError ? <EmptyState icon={<FolderOpen />} title={errorText(q.error)} /> : <Skeleton className="m-4 h-40" />
        ) : !tab || (counts[tab] ?? 0) === 0 ? (
          <EmptyState icon={<FolderOpen />} title={tab === 'contracts' ? t('emptyContracts') : t('empty', { year })} />
        ) : (
          <ul className="divide-y divide-line" role="tabpanel" aria-label={t(`kind.${tab}`)}>
            {tab === 'contracts' &&
              data.contracts!.map((c) => (
                <Row
                  key={c.id}
                  title={`${c.number} · ${c.customer.name}`}
                  meta={
                    <span className="flex flex-wrap items-center gap-2">
                      {d.date(c.startDate)} – {d.date(c.endDate)}
                      <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>{t(`contractStatus.${c.status}`)}</Badge>
                    </span>
                  }
                  action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/documents/contracts/${c.id}/pdf`} filename={`${c.number}.pdf`} label={t('openPdf', { name: c.number })} title={t('docTitle.contract', { number: c.number })} />}
                />
              ))}
            {tab === 'inspections' &&
              data.inspections!.flatMap((i) =>
                i.files.map((f) => (
                  <Row
                    key={`${i.id}:${f.id}`}
                    title={f.name || i.number}
                    meta={
                      <span className="flex flex-wrap items-center gap-x-2">
                        {i.inspectedOn ? d.date(i.inspectedOn) : '—'} · {i.elevator.name} · {i.elevator.building}
                        {i.reportNo && <span>· {t('reportNo', { no: i.reportNo })}</span>}
                        <ColorName color={i.labelColor} />
                      </span>
                    }
                    action={
                      f.mime === 'application/pdf' ? (
                        <PdfButton iconOnly direct className={ROW_HIT} url={portalInspectionFileUrl(i.id, f.id)} filename={f.name || `${i.number}.pdf`} label={t('openPdf', { name: f.name || i.number })} title={f.name || i.number} />
                      ) : (
                        <MediaLink items={[{ url: portalInspectionFileUrl(i.id, f.id), label: f.name || t('openFile'), kind: 'file' }]} className={cn('inline-flex h-11 items-center gap-1.5 px-2 text-sm text-brand hover:underline', ROW_HIT)}>
                          <Paperclip className="size-4" aria-hidden />
                          {t('openFile')}
                        </MediaLink>
                      )
                    }
                  />
                )),
              )}
            {tab === 'maintenance' &&
              data.maintenance.map((m) => (
                <Row
                  key={m.id}
                  title={t('maintenanceTitle', { month: monthName(m.period), elevator: m.elevator.name })}
                  meta={`${m.number ?? ''} · ${d.date(m.completedAt)} · ${m.elevator.building}`}
                  action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/maintenance/${m.id}/pdf`} filename={`${m.number ?? 'bakim'}-bakim-formu.pdf`} label={t('openPdf', { name: m.number ?? '' })} title={t('docTitle.maintenance', { number: m.number ?? '' })} />}
                />
              ))}
            {tab === 'faults' &&
              data.faults.map((f) => (
                <Row
                  key={f.id}
                  title={t('faultTitle', { number: f.number, elevator: f.elevator.name })}
                  meta={`${d.date(f.resolvedAt)} · ${f.elevator.building}${f.trapped ? ` · ${t('trapped')}` : ''}`}
                  action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/faults/${f.id}/pdf`} filename={`${f.number}-servis-formu.pdf`} label={t('openPdf', { name: f.number })} title={t('docTitle.fault', { number: f.number })} />}
                />
              ))}
            {tab === 'receipts' && (
              <>
                {data.receipts!.statements.map((s) => (
                  <Row
                    key={s.customerId}
                    title={t('statementTitle', { year })}
                    meta={`${s.customer} · ${d.date(s.from)} – ${d.date(s.to)}`}
                    action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/account/${s.customerId}/statement.pdf?from=${s.from}&to=${s.to}`} filename={`ekstre-${year}.pdf`} label={t('openPdf', { name: t('statementTitle', { year }) })} title={t('statementTitle', { year })} />}
                  />
                ))}
                {data.receipts!.payments.map((p) => (
                  <Row
                    key={p.id}
                    title={`${p.number} · ${money(p.amount, p.currency)}`}
                    meta={
                      <span className="flex flex-wrap items-center gap-2">
                        {d.date(p.paidOn)} · {tAcc(`method.${p.method}` as 'method.CASH')} · {p.customer}
                        {p.status === 'REVERSED' && <Badge tone="danger">{t('reversed')}</Badge>}
                      </span>
                    }
                    action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/account/payments/${p.id}/receipt.pdf`} filename={`${p.number}.pdf`} label={t('openPdf', { name: p.number })} title={t('docTitle.receipt', { number: p.number })} />}
                  />
                ))}
              </>
            )}
            {tab === 'scorecards' && (
              <>
                {data.scorecards!.cards.map((c) => (
                  <Row
                    key={`${c.customerId}:${c.period}`}
                    title={tSc('title')}
                    meta={`${c.customer} · ${tSc(`periods.${c.period}` as 'periods.ytd')}`}
                    action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/reports/scorecard/pdf?customerId=${c.customerId}&period=${c.period}`} filename={`karne_${c.period}.pdf`} label={t('openPdf', { name: tSc('title') })} title={tSc('title')} />}
                  />
                ))}
                {data.scorecards!.monthly.map((m) => (
                  <Row
                    key={`${m.buildingId}:${m.month}`}
                    title={t('monthlyTitle', { month: monthName(m.month) })}
                    meta={m.building}
                    action={<PdfButton iconOnly direct className={ROW_HIT} url={`/api/v1/portal/reports/monthly/pdf?buildingId=${m.buildingId}&month=${m.month}`} filename={`aylik-ozet_${m.month}.pdf`} label={t('openPdf', { name: t('monthlyTitle', { month: monthName(m.month) }) })} title={t('monthlyTitle', { month: monthName(m.month) })} />}
                  />
                ))}
              </>
            )}
          </ul>
        )}
      </Card>
      {tab === 'scorecards' && year !== thisYear && <p className="text-[0.8125rem] text-muted">{t('scorecardThisYear')}</p>}
    </div>
  );
}

export default function PortalDocumentsPage() {
  return (
    <Suspense>
      <PortalDocuments />
    </Suspense>
  );
}

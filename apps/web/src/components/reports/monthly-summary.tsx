'use client';
import { CalendarCheck, CircleCheck, FileText, Siren, TriangleAlert, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LabelStatusBadge } from '@/components/inspections/badges';
import { LabelBadge } from '@/components/registry/label-badge';
import { Badge, Card, CardHeader, EmptyState } from '@/components/ui/misc';
import { useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import type { MonthlySummary } from '@/lib/reports';
import { PdfButton } from '@/components/pdf-actions';

/** Portalda numara PDF menüsünü açar (görüntüle / paylaş / indir); ofiste kayıt ekranına gider. Bileşen dışarıda
 *  tanımlı: içeride tanımlansa her çizimde yeniden kurulur ve açık PDF menüsü kapanır. */
function SummaryLink({ portal, href, file, children }: { portal: boolean; href: string; file: string; children: ReactNode }) {
  return portal ? (
    <PdfButton variant="link" url={href} filename={file} label={String(children)} />
  ) : (
    <Link href={href} className="font-medium text-brand hover:underline">
      {children}
    </Link>
  );
}

/**
 * Müşteri aylık bakım özeti (B.8) gövdesi: ofis önizlemesi ve portal aynı görünümü kullanır. Fiyat, borç, maliyet,
 * iç not ve teknisyen telefonu yanıtta yoktur; burada da gösterilmez. Bağlantılar ofiste kayıt ekranına, portalda PDF'e gider.
 */
export function MonthlySummaryView({ data, portal }: { data: MonthlySummary; portal: boolean }) {
  const t = useTranslations('reportPages.monthly');
  const tfs = useTranslations('faults.status');
  const d = useDate();
  const day = useDay();
  const maintHref = (id: string) => (portal ? `/api/v1/portal/maintenance/${id}/pdf` : `/maintenance/${id}`);
  const faultHref = (id: string) => (portal ? `/api/v1/portal/faults/${id}/pdf` : `/faults/${id}`);
  const done = data.elevators.filter((e) => e.maintenance).length;
  const faults = data.elevators.reduce((s, e) => s + e.faults.length, 0);
  const trapped = data.elevators.reduce((s, e) => s + e.trappedCount, 0);
  const defects = data.elevators.reduce((s, e) => s + e.openDefects, 0);
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { icon: <CircleCheck />, label: t('maintDone'), value: `${done} / ${data.elevators.length}` },
          { icon: <TriangleAlert />, label: t('faults'), value: faults },
          { icon: <Siren />, label: t('trapped'), value: trapped },
          { icon: <Wrench />, label: t('openDefects'), value: defects },
        ].map((x) => (
          <Card key={x.label} className="flex items-center gap-3 p-3.5">
            <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4.5">
              {x.icon}
            </span>
            <span className="min-w-0">
              <dt className="text-[12px] leading-tight text-muted">{x.label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{x.value}</dd>
            </span>
          </Card>
        ))}
      </dl>
      {data.elevators.length === 0 ? (
        <Card>
          <EmptyState icon={<CalendarCheck />} title={t('noElevators')} />
        </Card>
      ) : (
        data.elevators.map((e) => (
          <Card key={e.id} className="min-w-0" data-testid="summary-elevator">
            <CardHeader
              title={e.name}
              description={e.code}
              actions={
                <span className="flex flex-wrap items-center gap-2">
                  <LabelBadge color={e.label.color} validUntil={e.label.validUntil} />
                  {e.label.status !== 'NONE' && <LabelStatusBadge status={e.label.status} />}
                </span>
              }
            />
            <div className="grid gap-4 p-4 text-sm sm:grid-cols-2 sm:p-5">
              <div>
                <p className="mb-1 text-[12px] font-medium tracking-wide text-muted uppercase">{t('maintenance')}</p>
                {e.maintenance ? (
                  <p>
                    <SummaryLink portal={portal} href={maintHref(e.maintenance.id)} file={`${e.maintenance.number ?? 'bakim'}-bakim-formu.pdf`}>{e.maintenance.number ?? t('form')}</SummaryLink> · {d.dateTime(e.maintenance.completedAt)}
                    <span className="block text-muted">
                      {t('technician', { name: e.maintenance.technician })}
                      {' · '}
                      {e.maintenance.notOkCount ? t('notOk', { count: e.maintenance.notOkCount }) : t('allOk')}
                    </span>
                  </p>
                ) : (
                  <Badge tone="warning">{t('notDone')}</Badge>
                )}
                {e.label.validUntil && <p className="mt-2 text-muted">{t('labelUntil', { date: day(e.label.validUntil) })}</p>}
                {e.openDefects > 0 && <p className="mt-1 text-warning">{t('defects', { count: e.openDefects })}</p>}
              </div>
              <div>
                <p className="mb-1 text-[12px] font-medium tracking-wide text-muted uppercase">{t('faultList')}</p>
                {e.faults.length === 0 ? (
                  <p className="text-muted">{t('noFaults')}</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {e.faults.map((f) => (
                      <li key={f.id}>
                        <SummaryLink portal={portal} href={faultHref(f.id)} file={`${f.number}-servis-formu.pdf`}>{f.number}</SummaryLink> · {d.date(f.createdAt)}
                        {f.trapped && (
                          <Badge tone="danger" className="ms-1.5 h-5 px-1.5">
                            {t('trappedBadge')}
                          </Badge>
                        )}
                        <span className="block text-muted">
                          {f.reason}
                          {' · '}
                          {f.resolvedAt ? t('closedAt', { date: d.date(f.resolvedAt) }) : tfs(f.status as 'OPEN')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>
        ))
      )}
      {data.pendingQuotes.length > 0 && (
        <Card className="min-w-0">
          <CardHeader icon={<FileText />} title={t('pendingQuotes')} />
          <ul className="divide-y divide-line">
            {data.pendingQuotes.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
                <span className="min-w-0">
                  {portal ? (
                    <Link href={`/portal/quotes/${q.id}`} className="font-medium text-brand hover:underline">
                      {q.displayNumber}
                    </Link>
                  ) : (
                    <Link href={`/quotes/${q.id}`} className="font-medium text-brand hover:underline">
                      {q.displayNumber}
                    </Link>
                  )}{' '}
                  · {q.title}
                </span>
                {q.validUntil && <span className="text-muted">{t('validUntil', { date: day(q.validUntil) })}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

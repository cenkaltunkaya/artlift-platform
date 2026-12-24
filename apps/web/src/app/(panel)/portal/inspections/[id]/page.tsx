'use client';
import { useQuery } from '@tanstack/react-query';
import { FileText, ListChecks, Paperclip, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use } from 'react';
import { ColorName, DefectStatusBadge, KindBadge, ResponsibilityBadge } from '@/components/inspections/badges';
import { BackLink } from '@/components/registry/back-link';
import { Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { portalInspectionFileUrl, type PortalInspection } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';

/** Bina yöneticisi: onaylı denetim kaydı, rapor/etiket dosyaları ve kusur listesi (iç notlar yok). */
export default function PortalInspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('inspections.portal');
  const day = useDay();
  const q = useQuery({ queryKey: ['portal', 'inspection', id], queryFn: () => api<PortalInspection>(`/portal/inspections/${id}`), retry: false });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/portal" className="text-brand hover:underline">{t('back')}</Link>} />;
  const r = q.data;
  const images = r.files.filter((f) => f.mime.startsWith('image/'));
  const docs = r.files.filter((f) => !f.mime.startsWith('image/'));
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={`/portal/elevators/${r.elevator.id}`}>{r.elevator.name}</BackLink>
        <h1 className="flex flex-wrap items-center gap-2 title-record">
          {t('detailTitle', { date: day(r.inspectedOn) })}
          <KindBadge kind={r.kind} />
        </h1>
        <p className="mt-1 font-mono text-sm text-muted">{r.number}</p>
      </div>
      <Card>
        <CardHeader icon={<ShieldCheck />} title={t('result')} />
        <dl className="grid grid-cols-2 gap-4 px-5 py-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted">{t('color')}</dt>
            <dd className="mt-0.5 font-medium">
              <ColorName color={r.labelColor} />
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t('validUntil')}</dt>
            <dd className="mt-0.5">{day(r.validUntil)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t('body')}</dt>
            <dd className="mt-0.5">{r.bodyName || '—'}</dd>
          </div>
          <div>
            <dt className="text-muted">{t('reportNo')}</dt>
            <dd className="mt-0.5">{r.reportNo || '—'}</dd>
          </div>
          {r.fixDeadline && (
            <div className="col-span-2">
              <dt className="text-muted">{t('fixDeadline')}</dt>
              <dd className="mt-0.5">{day(r.fixDeadline)}</dd>
            </div>
          )}
        </dl>
      </Card>
      <Card>
        <CardHeader icon={<Paperclip />} title={t('files')} />
        {r.files.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">{t('noFiles')}</p>
        ) : (
          <div className="flex flex-col gap-3 px-5 py-4">
            {images.length > 0 && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {images.map((f, i) => (
                  <MediaLink key={f.id} items={images.map((x, k) => ({ url: portalInspectionFileUrl(r.id, x.id), label: t('photoN', { n: k + 1 }) }))} index={i}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img loading="lazy" decoding="async" src={thumbUrl(portalInspectionFileUrl(r.id, f.id))} alt={t('photoN', { n: i + 1 })} className="aspect-square w-full rounded-lg object-cover ring-1 ring-line" />
                  </MediaLink>
                ))}
              </div>
            )}
            {docs.map((f) => (
              <MediaLink key={f.id} items={[{ url: portalInspectionFileUrl(r.id, f.id), label: f.name || t('document'), kind: 'file' }]} className="flex items-center gap-2 text-sm text-brand hover:underline">
                <FileText className="size-4" aria-hidden />
                {f.name || t('document')}
              </MediaLink>
            ))}
          </div>
        )}
      </Card>
      <Card>
        <CardHeader icon={<ListChecks />} title={t('defectsTitle', { count: r.defects.length })} description={t('defectsHint')} />
        {r.defects.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">{t('noDefects')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {r.defects.map((d) => (
              <li key={d.id} className="px-5 py-3">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ColorName color={d.color} className="text-sm font-medium" />
                  <ResponsibilityBadge value={d.responsibility} />
                  <DefectStatusBadge status={d.status} />
                  {d.quote && (
                    <Link href={`/portal/quotes/${d.quote.id}`} className="font-mono text-[0.8125rem] text-brand hover:underline">
                      {d.quote.number}
                    </Link>
                  )}
                </span>
                <p className="mt-1 text-sm font-medium">{d.title}</p>
                {d.group && <p className="text-[0.8125rem] text-muted">{d.group}</p>}
                {d.photoFileId && (
                  <MediaLink items={[{ url: portalInspectionFileUrl(r.id, d.photoFileId), label: t('photoOf', { title: d.title }) }]} className="mt-2 inline-block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img loading="lazy" decoding="async" src={thumbUrl(portalInspectionFileUrl(r.id, d.photoFileId))} alt={t('photoOf', { title: d.title })} className="size-16 rounded-lg object-cover ring-1 ring-line" />
                  </MediaLink>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

'use client';
import { periodOf, type Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarDays, Info, ListChecks, MapPin, Package, PenLine, Wrench } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { ChecklistView } from '@/components/maintenance/checklist';
import { PlanDialog, type PlanMode } from '@/components/maintenance/plan-dialog';
import { MaintenanceFlags, MaintenanceStatusBadge } from '@/components/maintenance/status';
import { BackLink } from '@/components/registry/back-link';
import { mapsUrl } from '@/components/registry/location-picker';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, EmptyState, FactStrip, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { elevatorLabel, type MaintenanceDetail } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import { FieldPartsList } from '@/components/stock/parts-list';
import { PdfButton } from '@/components/pdf-actions';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[0.8125rem] text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium">{children}</dd>
    </div>
  );
}

export default function MaintenanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('maintenance');
  const tf = useTranslations('faults');
  const d = useDate();
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const f = useFormatter();
  const [plan, setPlan] = useState<PlanMode | null>(null);
  const q = useQuery({ queryKey: ['maintenance', id], queryFn: () => api<MaintenanceDetail>(`/maintenance/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/maintenance" className="text-brand hover:underline">{t('title')}</Link>} />;
  const m = q.data as MaintenanceDetail & DeletedFields;
  const deleted = Boolean(m.deletedAt);
  const b = m.elevator.building;
  const file = (fid: string) => `/api/v1/maintenance/${m.id}/files/${fid}`;

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <div>
        <BackLink href="/maintenance">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon>
              <Wrench />
            </HeaderIcon>
            <h1 className="title-record">{elevatorLabel(m.elevator)}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
              {m.number && (
                <>
                  <span className="font-mono">{m.number}</span>·
                </>
              )}
              <Link href={`/elevators/${m.elevator.id}`} className="font-mono text-brand hover:underline">
                {m.elevator.code}
              </Link>
              ·
              <Link href={`/buildings/${b.id}`} className="inline-flex items-center gap-1 text-brand hover:underline">
                <Building2 className="size-3.5" aria-hidden />
                {b.customer.name === b.name ? b.name : `${b.name} · ${b.customer.name}`}
              </Link>
            </p>
          </div>
          {!deleted && <div className="flex flex-wrap gap-2">
            {m.status === 'PLANNED' && can('maintenance.manage') && (
              <>
                <Button variant="secondary" onClick={() => setPlan('date')}>
                  <CalendarDays className="size-4" aria-hidden />
                  {t('plan.edit')}
                </Button>
                <Button variant="secondary" onClick={() => setPlan('tech')}>
                  {t('plan.giveTech')}
                </Button>
                <PlanDialog
                  open={plan !== null}
                  onOpenChange={(v) => !v && setPlan(null)}
                  mode={plan ?? 'date'}
                  ids={[m.id]}
                  period={m.carriedOver ? periodOf(new Date()) : m.period}
                  initialDate={m.plannedDate}
                />
              </>
            )}
            {m.status === 'IN_PROGRESS' && can('maintenance.manage') && (
              <Button
                variant="secondary"
                onClick={() =>
                  confirm({
                    title: t('cancel'),
                    description: t('cancelConfirm'),
                    confirmLabel: t('cancel'),
                    danger: true,
                    run: async () => {
                      try {
                        await post(`/maintenance/${m.id}/cancel`);
                        void qc.invalidateQueries({ queryKey: ['maintenance'] });
                      } catch (e) {
                        toast.error(errorText(e));
                      }
                    },
                  })
                }
              >
                {t('cancel')}
              </Button>
            )}
            {m.status === 'COMPLETED' && (
              <PdfButton variant="primary" url={`/api/v1/maintenance/${m.id}/pdf`} filename={`${m.number ?? 'bakim'}-bakim-formu.pdf`} label={t('pdf')} />
            )}
            {m.status !== 'COMPLETED' && can('maintenance.manage') && <DeleteButton path={`/maintenance/${m.id}`} listHref="/maintenance" />}
          </div>}
        </div>
      </div>
      <DeletedBanner record={m} path={`/maintenance/${m.id}`} canRestore={can('maintenance.manage')} />
      {m.skippedAt && <Alert tone="warning">{t('skip.closed', { reason: m.skipReason || '—' })}</Alert>}
      <LinkedRecordsBand type="maintenance" id={m.id} listHref="/maintenance" />

      <FactStrip
        items={[
          {
            label: t('strip.status'),
            value: (
              <>
                <MaintenanceStatusBadge status={m.status} />
                <MaintenanceFlags m={{ ...m, signed: !!m.signatureFileId }} />
              </>
            ),
          },
          {
            label: t('field.technician'),
            value: m.responsible ? fullName(m.responsible) : <span className="text-warning">{t('unassigned')}</span>,
          },
          ...(m.status !== 'COMPLETED'
            ? [
                {
                  label: t('col.planned'),
                  value: m.plannedDate ? (
                    <span className={m.overdue ? 'font-medium text-danger' : undefined}>
                      {f.dateTime(new Date(`${m.plannedDate}T00:00:00Z`), { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' })}
                      {m.overdue && ` · ${t('plan.overdue')}`}
                    </span>
                  ) : (
                    <span className="text-warning">{t('plan.none')}</span>
                  ),
                },
              ]
            : []),
          { label: t('field.startedAt'), value: m.startedAt ? d.dateTime(m.startedAt) : <span className="text-muted">—</span> },
          { label: t('field.completedAt'), value: m.completedAt ? d.dateTime(m.completedAt) : <span className="text-muted">—</span> },
        ]}
      />

      <Card>
        <CardHeader icon={<Info />} title={t('info')} />
        <dl className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <Row label={t('field.customer')}>{b.customer.name}</Row>
          <Row label={t('field.startMethod')}>{m.startMethod ? t(`method.${m.startMethod}`) : '—'}</Row>
          <Row label={t('field.location')}>
            {m.locationStatus ? (
              <span className="flex flex-wrap items-center gap-2">
                {t(`location.${m.locationStatus}`, { distance: m.distanceM ?? 0 })}
                {m.latitude !== null && m.longitude !== null && (
                  <a href={mapsUrl(m.latitude, m.longitude)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-brand hover:underline">
                    <MapPin className="size-3.5" aria-hidden />
                    {t('onMap')}
                  </a>
                )}
              </span>
            ) : (
              '—'
            )}
          </Row>
          {m.price !== undefined && <Row label={t('field.price')}>{m.price === null ? '—' : `${m.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺`}</Row>}
          {m.receivedAt && m.completedAt && new Date(m.receivedAt).getTime() - new Date(m.completedAt).getTime() > 5 * 60_000 && (
            <Row label={t('field.receivedAt')}>{d.dateTime(m.receivedAt)}</Row>
          )}
        </dl>
        {m.qrPermission && (
          <div className="px-5 pb-5" data-testid="qr-permission-note">
            <Alert tone="brand">
              {tf('qrPermissionNote', { reason: tf(`qrReason.${m.qrPermission.reason}`), name: m.qrPermission.decidedBy ? `${m.qrPermission.decidedBy.firstName} ${m.qrPermission.decidedBy.lastName}` : '—' })}
            </Alert>
          </div>
        )}
        {m.qrSkipReason && (
          <div className="px-5 pb-5">
            <Alert tone="warning">{t('qrSkipReason', { reason: m.qrSkipReason })}</Alert>
          </div>
        )}
      </Card>

      {m.checklist && (
        <Card>
          <CardHeader icon={<ListChecks />} title={t('checklist')} description={m.status === 'COMPLETED' ? t('faults', { count: m.faultCount }) : undefined} />
          <ChecklistView checklist={m.checklist as Checklist} answers={m.answers ?? {}} />
        </Card>
      )}

      {m.status === 'COMPLETED' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader icon={<Package />} title={t('partsAndNote')} />
            <div className="flex flex-col gap-3 p-5 text-sm">
              {m.parts.length ? (
                <FieldPartsList parts={m.parts} linkable={can('stock.read')} />
              ) : (
                <p className="text-muted">{t('noParts')}</p>
              )}
              {m.note && <p className="whitespace-pre-wrap">{m.note}</p>}
              {m.photoFileIds.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {m.photoFileIds.map((fid, i) => (
                    <MediaLink key={fid} items={m.photoFileIds.map((x, k) => ({ url: file(x), label: t('photo', { n: k + 1 }) }))} index={i}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img loading="lazy" decoding="async" src={thumbUrl(file(fid))} alt={t('photo', { n: i + 1 })} className="aspect-square w-full rounded-lg border border-line object-cover" />
                    </MediaLink>
                  ))}
                </div>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader icon={<PenLine />} title={t('signature')} />
            <div className="p-5">
              {m.status === 'COMPLETED' && (
                <p className="mb-3 text-sm">{m.managerInformed ? t('managerInformed') : t('managerNotInformed')}</p>
              )}
              {m.signatureFileId ? (
                <div className="flex flex-col gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img loading="lazy" decoding="async" src={file(m.signatureFileId)} alt={t('signature')} className="h-32 w-full rounded-lg border border-line bg-white object-contain" />
                  <p className="font-medium">{m.signerName}</p>
                </div>
              ) : (
                <Alert tone="warning">
                  {m.managerSmsAt ? t('unsignedSms', { time: d.dateTime(m.managerSmsAt) }) : t('unsignedNoSms')}
                  {m.signatureMissingReason && <span className="mt-1 block">{m.signatureMissingReason}</span>}
                </Alert>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

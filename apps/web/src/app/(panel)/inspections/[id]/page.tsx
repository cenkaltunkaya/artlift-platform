'use client';
import { addDays, DEFAULT_INSPECTION_SETTINGS, fixDaysFor, INSPECTION_FILE_MAX } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, History, Link2, Paperclip, PencilLine, PowerOff, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useRefreshInspections } from '@/components/inspections/appointment-dialogs';
import { ColorName, FixStateBadge, InspectionStatusBadge, KindBadge, LabelStatusBadge, AppointmentStatusBadge } from '@/components/inspections/badges';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { DefectsCard } from '@/components/inspections/defects';
import { FilePicker, InspectionFields, needsFix, type InspectionValues } from '@/components/inspections/inspection-fields';
import { RunStateBadge } from '@/components/faults/badges';
import { BackLink } from '@/components/registry/back-link';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { inspectionFileUrl, useInspectionSettings, type InspectionDetail } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';

const toValues = (r: InspectionDetail): InspectionValues => ({
  inspectedOn: r.inspectedOn ?? '',
  bodyName: r.bodyName,
  inspectorName: r.inspectorName,
  reportNo: r.reportNo,
  labelColor: r.labelColor,
  validUntil: r.validUntil ?? '',
  fixDeadline: r.fixDeadline ?? '',
  note: r.note,
  accompaniedById: r.accompaniedBy?.id ?? '',
  touched: { validUntil: true, fixDeadline: !!r.fixDeadline },
});

/** Onay bekleyeni tamamlama (PATCH) veya onaylıda gerekçeli düzeltme: yalnızca değişen alanlar gönderilir. */
function FieldsDialog({ r, mode, onClose, onSaved }: { r: InspectionDetail; mode: 'edit' | 'correct'; onClose: () => void; onSaved: (x: InspectionDetail) => void }) {
  const t = useTranslations('inspections.detail');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const initial = toValues(r);
  const [v, setV] = useState<InspectionValues>(initial);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const changed: Record<string, unknown> = {};
  const keys = ['inspectedOn', 'bodyName', 'inspectorName', 'reportNo', 'labelColor', 'validUntil', 'fixDeadline', 'note', 'accompaniedById'] as const;
  for (const k of keys) {
    if (v[k] === initial[k]) continue;
    changed[k] = ['validUntil', 'fixDeadline', 'accompaniedById'].includes(k) ? v[k] || null : v[k];
  }
  const count = Object.keys(changed).length;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="md"
      title={t(mode === 'edit' ? 'editTitle' : 'correctTitle')}
      description={t(mode === 'edit' ? 'editHint' : 'correctHint')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!count || (mode === 'correct' && reason.trim().length < 3)}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const body = { ...changed, version: r.version, ...(mode === 'correct' ? { reason: reason.trim() } : {}) };
                const x = await api<InspectionDetail>(mode === 'edit' ? `/inspections/${r.id}` : `/inspections/${r.id}/correct`, { method: mode === 'edit' ? 'PATCH' : 'POST', body });
                toast.success(t(mode === 'edit' ? 'edited' : 'corrected'));
                onSaved(x);
                onClose();
              } catch (e) {
                if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t(mode === 'edit' ? 'saveEdit' : 'saveCorrect')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <InspectionFields value={v} onChange={setV} errors={errors} />
        {mode === 'correct' && (
          <Field label={t('reason')} hint={t('reasonHint')}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

function ApproveDialog({ r, onClose, onSaved }: { r: InspectionDetail; onClose: () => void; onSaved: (x: InspectionDetail) => void }) {
  const t = useTranslations('inspections.detail');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const settings = useInspectionSettings();
  const day = useDay();
  const fix = needsFix(r.labelColor);
  const [deadline, setDeadline] = useState(r.fixDeadline ?? (r.inspectedOn ? addDays(r.inspectedOn, fixDaysFor(r.labelColor, settings.data ?? DEFAULT_INSPECTION_SETTINGS) ?? 0) : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('approveTitle')}
      description={t('approveText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const x = await post<InspectionDetail>(`/inspections/${r.id}/approve`, { version: r.version, ...(fix && deadline ? { fixDeadline: deadline } : {}) });
                toast.success(t('approved'));
                onSaved(x);
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <CheckCircle2 className="size-4" aria-hidden />
            {t('approve')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <ColorName color={r.labelColor} className="font-medium" />· {t('validUntilShort')}: {day(r.validUntil)}
        </p>
        {fix && (
          <Field label={t('fixDeadline')} hint={t('fixDeadlineHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />}
          </Field>
        )}
        {(!r.bodyName || !r.defects.length) && <Alert tone="warning">{t('approveIncomplete')}</Alert>}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

function AddFiles({ r, onSaved }: { r: InspectionDetail; onSaved: (x: InspectionDetail) => void }) {
  const t = useTranslations('inspections.detail');
  const errorText = useErrorText();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const left = INSPECTION_FILE_MAX - r.files.length;
  if (left <= 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-line px-5 py-4">
      <FilePicker files={files} onChange={setFiles} max={left} />
      {files.length > 0 && (
        <Button
          className="self-start"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const form = new FormData();
              for (const f of files) form.append('files', f, f.name);
              onSaved(await api<InspectionDetail>(`/inspections/${r.id}/files`, { method: 'POST', form }));
              setFiles([]);
              toast.success(t('filesSaved'));
            } catch (e) {
              toast.error(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('uploadFiles', { count: files.length })}
        </Button>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children || '—'}</dd>
    </div>
  );
}

const ACTION_KEYS = ['inspection.create', 'inspection.update', 'inspection.approve', 'inspection.correct', 'inspection.files', 'inspection.defects_add', 'inspection.defect_update', 'inspection.defect_photo', 'inspection.defect_quote', 'inspection.defects_fixed'];

function Detail({ id }: { id: string }) {
  const t = useTranslations('inspections');
  const td = useTranslations('inspections.detail');
  const day = useDay();
  const d = useDate();
  const qc = useQueryClient();
  const params = useSearchParams();
  const errorText = useErrorText();
  const refreshAll = useRefreshInspections();
  const { confirm, dialog } = useConfirm();
  const [mode, setMode] = useState<'edit' | 'correct' | 'approve' | null>(null);
  const [addOpen, setAddOpen] = useState(params.get('defects') === '1');
  const key = ['inspection', id];
  const q = useQuery({ queryKey: key, queryFn: () => api<InspectionDetail>(`/inspections/${id}`) });
  const set = (x: InspectionDetail) => {
    qc.setQueryData(key, x);
    refreshAll();
  };
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={td('notFound')} action={<Link href="/inspections" className="text-brand hover:underline">{t('title')}</Link>} />;
  const r = q.data;
  const pending = r.status === 'PENDING_APPROVAL';
  const awaitingFollowUp = r.status === 'APPROVED' && needsFix(r.labelColor) && !r.followUps.length;
  const images = r.files.filter((f) => f.mime.startsWith('image/'));
  const docs = r.files.filter((f) => !f.mime.startsWith('image/'));

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <div>
        <BackLink href="/inspections">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              <span className="font-mono">{r.number}</span>
              <InspectionStatusBadge status={r.status} />
              <KindBadge kind={r.kind} />
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <ColorName color={r.labelColor} className="text-base font-semibold" />
              {r.validUntil && <span className="text-sm text-muted">{t('overview.validUntil', { date: day(r.validUntil) })}</span>}
              {r.fixState && r.fixDeadline && <FixStateBadge state={r.fixState} deadline={day(r.fixDeadline)} />}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Link href={`/elevators/${r.elevator.id}`} className="font-medium text-brand hover:underline">
                {r.building.name} – {r.elevator.name} <span className="font-mono text-xs">{r.elevator.code}</span>
              </Link>
              <span className="text-muted">· {r.customer.name}</span>
              <RunStateBadge state={r.elevatorRunState} />
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              {td('elevatorLabel')}: <ColorName color={r.elevator.labelColor} /> <LabelStatusBadge status={r.elevator.labelStatus} daysLeft={r.elevator.daysLeft} color={r.elevator.labelColor} fixDaysLeft={r.elevator.fixDaysLeft} />
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {r.can.approve && (
              <Button onClick={() => setMode('approve')}>
                <CheckCircle2 className="size-4" aria-hidden />
                {td('approve')}
              </Button>
            )}
            {r.can.edit && (
              <Button variant="secondary" onClick={() => setMode('edit')}>
                <PencilLine className="size-4" aria-hidden />
                {td('edit')}
              </Button>
            )}
            {r.can.correct && (
              <Button variant="secondary" onClick={() => setMode('correct')}>
                <PencilLine className="size-4" aria-hidden />
                {td('correct')}
              </Button>
            )}
            {awaitingFollowUp && r.can.correct && (
              <LinkButton variant="secondary" href={`/inspections/new?elevator=${r.elevator.id}&kind=FOLLOW_UP&follows=${r.id}`}>
                <Link2 className="size-4" aria-hidden />
                {td('followUp')}
              </LinkButton>
            )}
          </div>
        </div>
      </div>

      {pending && <Alert tone="warning">{r.can.approve ? td('pendingOffice') : td('pendingTech')}</Alert>}
      {r.askOutOfService && (
        <Alert tone="danger">
          <span className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="flex flex-1 items-center gap-2">
              <TriangleAlert className="size-4 shrink-0" aria-hidden />
              {td('askOutOfService')}
            </span>
            <Button
              variant="danger"
              size="sm"
              onClick={() =>
                confirm({
                  title: td('outOfServiceTitle'),
                  description: td('outOfServiceText'),
                  confirmLabel: td('outOfService'),
                  danger: true,
                  run: async () => {
                    try {
                      set(await post<InspectionDetail>(`/inspections/${r.id}/out-of-service`, { confirm: true }));
                      toast.success(td('outOfServiceDone'));
                    } catch (e) {
                      toast.error(errorText(e));
                    }
                  },
                })
              }
            >
              <PowerOff className="size-4" aria-hidden />
              {td('outOfService')}
            </Button>
          </span>
        </Alert>
      )}

      {/* Telefonda bölümler tek açık akordeon (Cenk 22.12); kusur varsa kusurlar açık gelir. Geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly defaultOpen={r.defects.length ? 'defects' : 'summary'}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <AccordionItem id="summary">
        <Card>
          <CardHeader icon={<ShieldCheck />} title={td('summary')} summary={[day(r.inspectedOn), r.bodyName].filter(Boolean).join(' · ')} />
          <dl className="grid gap-4 px-5 py-4 sm:grid-cols-2">
            <Row label={td('inspectedOn')}>{day(r.inspectedOn)}</Row>
            <Row label={td('validUntil')}>{r.validUntil ? day(r.validUntil) : td('noValidUntil')}</Row>
            <Row label={td('body')}>{r.bodyName}</Row>
            <Row label={td('inspector')}>{r.inspectorName}</Row>
            <Row label={td('reportNo')}>{r.reportNo}</Row>
            {needsFix(r.labelColor) && <Row label={td('fixDeadline')}>{r.fixDeadline ? day(r.fixDeadline) : td('fixOnApprove')}</Row>}
            <Row label={td('accompanied')}>{r.accompaniedBy ? fullName(r.accompaniedBy) : ''}</Row>
            <Row label={td('source')}>
              {t(`source.${r.source}`)}
              {r.createdBy ? ` · ${fullName(r.createdBy)}` : ''} · {d.dateTime(r.createdAt)}
            </Row>
            {r.approvedAt && <Row label={td('approvedBy')}>{`${r.approvedBy ? fullName(r.approvedBy) : ''} · ${d.dateTime(r.approvedAt)}`}</Row>}
            {r.correction && (
              <Row label={td('correction')}>
                {td('correctionText', { count: r.correction.count, reason: r.correction.lastReason })}
              </Row>
            )}
            {r.note && (
              <div className="sm:col-span-2">
                <Row label={td('note')}>{r.note}</Row>
              </div>
            )}
          </dl>
        </Card>
        </AccordionItem>
        <AccordionItem id="links">
        <Card className="h-fit">
          <CardHeader icon={<Link2 />} title={td('links')} />
          <ul className="flex flex-col gap-2 px-5 py-4 text-sm">
            {r.followsInspection && (
              <li>
                {td('follows')}:{' '}
                <Link href={`/inspections/${r.followsInspection.id}`} className="font-mono text-brand hover:underline">
                  {r.followsInspection.number}
                </Link>{' '}
                <ColorName color={r.followsInspection.labelColor} />
              </li>
            )}
            {r.followUps.map((f) => (
              <li key={f.id}>
                {td('followedBy')}:{' '}
                <Link href={`/inspections/${f.id}`} className="font-mono text-brand hover:underline">
                  {f.number}
                </Link>{' '}
                <ColorName color={f.labelColor} />
              </li>
            ))}
            {awaitingFollowUp && <li className="text-warning">{td('awaitingFollowUp')}</li>}
            {r.appointment && (
              <li className="flex flex-wrap items-center gap-2">
                {td('appointment')}: {day(r.appointment.plannedOn)} <AppointmentStatusBadge status={r.appointment.status} />
              </li>
            )}
            {r.workOrder && (
              <li>
                {td('workOrder')}:{' '}
                <Link href={`/work-orders/${r.workOrder.id}`} className="font-mono text-brand hover:underline">
                  {r.workOrder.number}
                </Link>
              </li>
            )}
            {!r.followsInspection && !r.followUps.length && !awaitingFollowUp && !r.appointment && !r.workOrder && <li className="text-muted">—</li>}
          </ul>
        </Card>
        </AccordionItem>
      </div>

      <AccordionItem id="files">
      <Card>
        <CardHeader icon={<Paperclip />} title={td('files', { count: r.files.length })} description={td('filesHint')} />
        {r.files.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">{td('noFiles')}</p>
        ) : (
          <div className="flex flex-col gap-3 px-5 py-4">
            {images.length > 0 && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {images.map((f, i) => (
                  <a key={f.id} href={inspectionFileUrl(r.id, f.id)} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={inspectionFileUrl(r.id, f.id)} alt={td('photoN', { n: i + 1 })} className="aspect-square w-full rounded-lg object-cover ring-1 ring-line" />
                  </a>
                ))}
              </div>
            )}
            {docs.map((f) => (
              <a key={f.id} href={inspectionFileUrl(r.id, f.id)} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-sm text-brand hover:underline">
                <FileText className="size-4" aria-hidden />
                {f.name || td('document')}
              </a>
            ))}
          </div>
        )}
        {(r.can.defects || r.can.edit) && <AddFiles r={r} onSaved={set} />}
      </Card>
      </AccordionItem>

      <AccordionItem id="defects">
        <DefectsCard inspection={r} onChange={set} addOpen={addOpen} setAddOpen={setAddOpen} />
      </AccordionItem>

      {r.history.length > 0 && (
        <AccordionItem id="history">
        <Card>
          <CardHeader icon={<History />} title={td('history')} />
          <ol className="divide-y divide-line">
            {r.history.map((h) => {
              const after = (h.after ?? {}) as Record<string, unknown>;
              return (
                <li key={h.id} className="px-5 py-3 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{ACTION_KEYS.includes(h.action) ? td(`action.${h.action.replace('inspection.', '')}`) : h.action}</span>
                    <span className="text-[13px] text-muted">
                      {h.by ? fullName(h.by) : ''} · {d.dateTime(h.at)}
                    </span>
                  </span>
                  {h.action === 'inspection.correct' && (
                    <span className="mt-1 block text-[13px] text-muted">
                      {typeof after.reason === 'string' && <Badge>{after.reason}</Badge>}{' '}
                      {Object.keys(after)
                        .filter((k) => k !== 'reason')
                        .map((k) => `${k}: ${String((h.before as Record<string, unknown> | null)?.[k] ?? '—')} → ${String(after[k] ?? '—')}`)
                        .join(' · ')}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </Card>
        </AccordionItem>
      )}
      </AccordionGroup>

      {(mode === 'edit' || mode === 'correct') && <FieldsDialog r={r} mode={mode} onClose={() => setMode(null)} onSaved={set} />}
      {mode === 'approve' && <ApproveDialog r={r} onClose={() => setMode(null)} onSaved={set} />}
    </div>
  );
}

export default function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <Detail id={id} />
    </Suspense>
  );
}

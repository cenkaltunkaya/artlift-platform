'use client';
import {
  DRIVE_TYPES,
  NOTIFIED_BODY_RESULTS,
  STEP_PHOTO_MAX,
  type DriveType,
  type InspectionResult,
} from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  Check,
  CircleSlash,
  ClipboardCheck,
  CloudUpload,
  FilePlus2,
  FileText,
  MapPin,
  MessageSquareWarning,
  Package,
  PackageMinus,
  PackagePlus,
  Phone,
  Plus,
  RotateCcw,
  StickyNote,
  Undo2,
  UserCheck,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { SignaturePad } from '@/components/maintenance/signature-pad';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { submitAction } from '@/lib/field-actions';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { todayIso, useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import {
  compressImage,
  EN81_DOT,
  FIELD_OPEN,
  fileUrl,
  submitField,
  useFieldQueue,
  type WorkOrderDetail,
  type WorkOrderEntry,
  type WorkOrderSettingsView,
  type WorkOrderStep,
} from '@/lib/work-orders';
import { En81Dot } from './badges';
import { PdfButton } from '@/components/pdf-actions';
import { MediaLink } from '@/components/ui/media-viewer';

/** İş emrini sunucudan yeniden yükletir (ofis ve saha ekranı aynı anahtarı kullanır). */
export function useRefreshWorkOrder(id: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['work-order', id] });
    void qc.invalidateQueries({ queryKey: ['work-orders'] });
  };
}

/** Saha kaydını gönderir; çekim yoksa "telefonda bekliyor" der. */
export function useFieldSubmit(w: WorkOrderDetail) {
  const t = useTranslations('workOrders.sync');
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  return async (op: Omit<Parameters<typeof submitField>[0], 'workOrderId'>): Promise<boolean> => {
    try {
      const r = await submitField({ ...op, workOrderId: w.id });
      if (r.queued) toast.warning(t('queued'));
      else refresh();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      refresh();
      return false;
    }
  };
}

function PendingMark() {
  const t = useTranslations('workOrders.sync');
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
      <CloudUpload className="size-3.5" aria-hidden />
      {t('pendingOne')}
    </span>
  );
}

function Photos({ workOrderId, ids, local = [] }: { workOrderId: string; ids: string[]; local?: string[] }) {
  const t = useTranslations('workOrders');
  if (!ids.length && !local.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {ids.map((f, i) => (
        <MediaLink key={f} items={ids.map((x, k) => ({ url: fileUrl(workOrderId, x), label: t('photoN', { n: k + 1 }) }))} index={i}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={fileUrl(workOrderId, f)}
            alt={t('photoN', { n: i + 1 })}
            className="size-16 rounded-lg border border-line object-cover"
            loading="lazy"
          />
        </MediaLink>
      ))}
      {local.map((p, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`l${i}`}
          src={p}
          alt={t('photoN', { n: ids.length + i + 1 })}
          className="size-16 rounded-lg border border-dashed border-warning object-cover opacity-80"
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Adımlar

/**
 * Adım listesi: tek dokunuşla "Yapıldı", "Gerek yok" (kısa gerekçe), fotoğraf (en fazla 5) ve geri alma.
 * İşaretler çevrimdışı kuyruktan gider; bekleyen işaret ekranda hemen görünür.
 */
export function StepsCard({ w, canMark }: { w: WorkOrderDetail; canMark: boolean }) {
  const t = useTranslations('workOrders.steps');
  const tw = useTranslations('workOrders');
  const d = useDate();
  const submit = useFieldSubmit(w);
  const refresh = useRefreshWorkOrder(w.id);
  const tSync = useTranslations('workOrders.sync');
  const errorText = useErrorText();
  const pending = useFieldQueue(w.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const [photoFor, setPhotoFor] = useState<WorkOrderStep | null>(null);
  const [notNeeded, setNotNeeded] = useState<WorkOrderStep | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRequired, setNewRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const open = FIELD_OPEN.includes(w.status);
  const marking = canMark && open;

  const view = (s: WorkOrderStep) => {
    const ops = pending.filter((o) => o.stepId === s.id);
    const last = ops.at(-1);
    return {
      status: (last?.data.status as WorkOrderStep['status']) ?? s.status,
      waiting: ops.length > 0,
      localPhotos: ops.flatMap((o) => o.photos ?? []),
    };
  };
  const doneCount = w.steps.filter((s) => view(s).status !== 'TODO').length;

  const mark = (s: WorkOrderStep, status: WorkOrderStep['status'], reason = '', photos: string[] = []) =>
    submit({
      kind: 'step',
      path: `/work-orders/${w.id}/steps/${s.id}/mark`,
      method: 'POST',
      multipart: true,
      data: { status, reason, note: '' },
      photos,
      stepId: s.id,
      label: s.title,
    });

  const onPhotos = async (files: FileList | null) => {
    const s = photoFor;
    if (!s || !files?.length) return;
    const v = view(s);
    const room = STEP_PHOTO_MAX - s.photoFileIds.length - v.localPhotos.length;
    const list: string[] = [];
    for (const f of [...files].slice(0, Math.max(0, room))) {
      try {
        list.push(await compressImage(f));
      } catch {
        toast.error(tw('photoError'));
      }
    }
    if (fileInput.current) fileInput.current.value = '';
    setPhotoFor(null);
    if (list.length) await mark(s, v.status === 'TODO' ? 'DONE' : v.status, s.reason, list);
  };

  const addStep = async () => {
    setBusy(true);
    try {
      // Çekim yoksa yeni adım telefonda bekler (tekil kimlikle); internet gelince listeye eklenir.
      const r = await submitAction({ kind: 'workOrderStep', path: `/work-orders/${w.id}/steps`, body: { title: newTitle.trim(), required: newRequired }, label: `${w.number} · ${newTitle.trim()}`, refId: w.id });
      if (r.queued) toast.warning(tSync('queued'));
      setNewTitle('');
      setAdding(false);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={t('title')}
        description={t('progress', {
          done: doneCount,
          total: w.steps.length,
          required: w.stepCounts.required,
        })}
        actions={
          w.permissions.manage &&
          open && (
            <Button size="sm" variant="secondary" onClick={() => setAdding((x) => !x)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {adding && (
        <div className="flex flex-col gap-2 border-b border-line p-4 sm:flex-row sm:items-end">
          <Field label={t('newTitle')} className="flex-1">
            {(id) => (
              <Input id={id} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={200} />
            )}
          </Field>
          <div className="pb-2.5">
            <Checkbox
              label={t('required')}
              checked={newRequired}
              onChange={(e) => setNewRequired(e.target.checked)}
            />
          </div>
          <Button loading={busy} disabled={!newTitle.trim()} onClick={addStep}>
            {t('addConfirm')}
          </Button>
        </div>
      )}
      <ol className="divide-y divide-line">
        {w.steps.map((s, i) => {
          const v = view(s);
          return (
            <li
              key={s.id}
              className={cn('px-4 py-3', v.status === 'TODO' ? '' : 'bg-canvas/40')}
              aria-label={t('stepN', { n: i + 1, title: s.title })}
            >
              <div className="flex items-start gap-3">
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                    v.status === 'DONE'
                      ? 'bg-success text-white'
                      : v.status === 'NOT_NEEDED'
                        ? 'bg-line text-muted'
                        : 'bg-canvas text-muted ring-1 ring-line',
                  )}
                >
                  {v.status === 'DONE' ? (
                    <Check className="size-4" />
                  ) : v.status === 'NOT_NEEDED' ? (
                    <CircleSlash className="size-4" />
                  ) : (
                    i + 1
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      'flex flex-wrap items-center gap-2 font-medium',
                      v.status === 'NOT_NEEDED' && 'text-muted line-through decoration-muted/60',
                    )}
                  >
                    {s.color && <En81Dot color={s.color} />}
                    <span>{s.title}</span>
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                    {!s.required && <Badge>{t('optional')}</Badge>}
                    {s.source === 'EN81' && <Badge tone="brand">{t('fromEn81')}</Badge>}
                    {s.source === 'EXTRA' && <Badge>{t('extra')}</Badge>}
                    {v.status !== 'TODO' && !v.waiting && s.doneBy && (
                      <span>
                        {tw(`stepStatus.${v.status}`)} · {fullName(s.doneBy)} · {d.dateTime(s.doneAt)}
                      </span>
                    )}
                    {v.waiting && <PendingMark />}
                  </p>
                  {v.status === 'NOT_NEEDED' && s.reason && !v.waiting && (
                    <p className="mt-0.5 text-[13px] text-muted">{t('reasonShown', { reason: s.reason })}</p>
                  )}
                  <Photos workOrderId={w.id} ids={s.photoFileIds} local={v.localPhotos} />
                </div>
              </div>
              {marking && (
                <div className="mt-2.5 flex gap-2 ps-10">
                  {v.status === 'TODO' ? (
                    <>
                      <Button
                        className="h-12 flex-1 sm:h-10 sm:flex-none"
                        onClick={() => void mark(s, 'DONE')}
                      >
                        <Check className="size-4" aria-hidden />
                        {t('done')}
                      </Button>
                      <Button variant="secondary" className="h-12 sm:h-10" onClick={() => setNotNeeded(s)}>
                        {t('notNeeded')}
                      </Button>
                    </>
                  ) : (
                    <Button variant="ghost" className="h-12 sm:h-10" onClick={() => void mark(s, 'TODO')}>
                      <Undo2 className="size-4" aria-hidden />
                      {t('undo')}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    className="h-12 w-12 shrink-0 px-0 sm:h-10 sm:w-auto sm:px-3"
                    aria-label={t('addPhoto', { title: s.title })}
                    disabled={s.photoFileIds.length + v.localPhotos.length >= STEP_PHOTO_MAX}
                    onClick={() => {
                      setPhotoFor(s);
                      fileInput.current?.click();
                    }}
                  >
                    {/* Tablet/bilgisayarda yazılı; telefonda belirgin simge (ekran-tablet-19: küçük simge anlaşılmıyordu). */}
                    <Camera className="size-5 sm:size-4" aria-hidden />
                    <span className="max-sm:hidden">{t('photoShort')}</span>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => void onPhotos(e.target.files)}
      />
      <SimpleDialog
        key={notNeeded?.id}
        open={!!notNeeded}
        onOpenChange={(o) => !o && setNotNeeded(null)}
        title={t('notNeededTitle')}
        description={notNeeded?.title}
        label={t('notNeededReason')}
        kind="reason"
        confirmLabel={t('notNeeded')}
        onSubmit={async (reason) => {
          if (notNeeded) await mark(notNeeded, 'NOT_NEEDED', reason);
        }}
      />
    </Card>
  );
}

// ---------------------------------------------------------------- Müşteriye ait işler

export function CustomerTasksCard({ w, canMark }: { w: WorkOrderDetail; canMark: boolean }) {
  const t = useTranslations('workOrders.tasks');
  const tw = useTranslations('workOrders');
  const submit = useFieldSubmit(w);
  const refresh = useRefreshWorkOrder(w.id);
  const tSync = useTranslations('workOrders.sync');
  const errorText = useErrorText();
  const pending = useFieldQueue(w.id);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = [...FIELD_OPEN, 'COMPLETED'].includes(w.status);
  if (!w.customerTasks.length && !(w.permissions.manage && editable)) return null;
  const statusOf = (id: string, s: 'PENDING' | 'DONE') =>
    (pending.filter((o) => o.taskId === id).at(-1)?.data.status as 'PENDING' | 'DONE' | undefined) ?? s;
  const pendingCount = w.customerTasks.filter((x) => statusOf(x.id, x.status) === 'PENDING').length;
  return (
    <Card>
      <CardHeader
        title={t('title')}
        description={pendingCount ? t('pending', { count: pendingCount }) : t('description')}
      />
      <ul className="divide-y divide-line">
        {w.customerTasks.map((x) => {
          const status = statusOf(x.id, x.status);
          const waiting = pending.some((o) => o.taskId === x.id);
          return (
            <li
              key={x.id}
              className={cn(
                'flex flex-wrap items-center gap-3 px-4 py-3',
                status === 'PENDING' && 'bg-warning-soft/40',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{x.title}</span>
                <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                  <Badge tone={status === 'DONE' ? 'success' : 'warning'}>{tw(`taskStatus.${status}`)}</Badge>
                  {waiting && <PendingMark />}
                </span>
              </span>
              {canMark && editable && (
                <Button
                  variant={status === 'DONE' ? 'ghost' : 'secondary'}
                  className="h-11 sm:h-9"
                  onClick={() => {
                    const next = status === 'DONE' ? 'PENDING' : 'DONE';
                    void submit({
                      kind: 'task',
                      path: `/work-orders/${w.id}/customer-tasks/${x.id}/mark`,
                      method: 'POST',
                      data: { status: next },
                      taskId: x.id,
                      label: x.title,
                    });
                  }}
                >
                  {status === 'DONE' ? (
                    <>
                      <Undo2 className="size-4" aria-hidden />
                      {t('markPending')}
                    </>
                  ) : (
                    <>
                      <Check className="size-4" aria-hidden />
                      {t('markDone')}
                    </>
                  )}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {w.permissions.manage && editable && (
        <div className="flex gap-2 border-t border-line p-4">
          <Input
            aria-label={t('newTask')}
            placeholder={t('newTask')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
          />
          <Button
            variant="secondary"
            loading={busy}
            disabled={!title.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await submitAction({ kind: 'workOrderTask', path: `/work-orders/${w.id}/customer-tasks`, body: { title: title.trim() }, label: `${w.number} · ${title.trim()}`, refId: w.id });
                if (r.queued) toast.warning(tSync('queued'));
                setTitle('');
                refresh();
              } catch (e) {
                toast.error(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Plus className="size-4" aria-hidden />
            {t('add')}
          </Button>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Son muayene

const RESULTS: InspectionResult[] = ['OK', 'NOT_OK', 'NA'];

/**
 * Son muayene formu: başlatma (tahrik tipi boşsa seçilir), madde cevapları (Uygun / Uygun değil / Yok; ölçümlü
 * maddede değer), ofis gerekçeli onayı ve onaylanmış kuruluş muayenesi.
 */
export function InspectionCard({ w, canAnswer }: { w: WorkOrderDetail; canAnswer: boolean }) {
  const t = useTranslations('workOrders.inspection');
  const tw = useTranslations('workOrders');
  const day = useDay();
  const refresh = useRefreshWorkOrder(w.id);
  const submit = useFieldSubmit(w);
  const tSync = useTranslations('workOrders.sync');
  const errorText = useErrorText();
  const pending = useFieldQueue(w.id);
  const [elevatorId, setElevatorId] = useState(w.elevators.length === 1 ? w.elevators[0]!.id : '');
  const [driveType, setDriveType] = useState<DriveType | ''>('');
  const [busy, setBusy] = useState(false);
  const [override, setOverride] = useState(false);
  const [nbOpen, setNbOpen] = useState(false);
  const open = FIELD_OPEN.includes(w.status);
  const ins = w.inspection;

  if (!ins) {
    if (!canAnswer || !open)
      return w.inspectionRequired ? (
        <Card>
          <CardHeader title={t('title')} description={t('notStarted')} />
        </Card>
      ) : null;
    const e = w.elevators.find((x) => x.id === elevatorId);
    const needType = !!e && !e.driveType;
    return (
      <Card>
        <CardHeader
          title={t('title')}
          description={w.inspectionRequired ? t('requiredText') : t('optionalText')}
        />
        <div className="flex flex-col gap-3 p-4">
          {w.elevators.length > 1 && (
            <Field label={t('elevator')}>
              {(id) => (
                <Select id={id} value={elevatorId} onChange={(ev) => setElevatorId(ev.target.value)}>
                  <option value="">{t('chooseElevator')}</option>
                  {w.elevators.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.code})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {e?.driveType && (
            <p className="text-sm text-muted">{t('driveTypeIs', { type: tw(`driveType.${e.driveType}`) })}</p>
          )}
          {needType && (
            <Field label={t('driveType')} hint={t('driveTypeHint')}>
              {(id, d) => (
                <Select
                  id={id}
                  aria-describedby={d}
                  value={driveType}
                  onChange={(ev) => setDriveType(ev.target.value as DriveType | '')}
                >
                  <option value="">{t('chooseDriveType')}</option>
                  {DRIVE_TYPES.map((k) => (
                    <option key={k} value={k}>
                      {tw(`driveType.${k}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Button
            className="h-12 sm:h-10 sm:self-start"
            loading={busy}
            disabled={!elevatorId || (needType && !driveType)}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await submitAction({ kind: 'inspectionStart', path: `/work-orders/${w.id}/inspection/start`, body: { elevatorId, ...(driveType ? { driveType } : {}), at: new Date().toISOString() }, label: w.number, refId: w.id });
                if (r.queued) toast.warning(tSync('queued'));
                refresh();
              } catch (err) {
                toast.error(errorText(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <ClipboardCheck className="size-4" aria-hidden />
            {t('start')}
          </Button>
        </div>
      </Card>
    );
  }

  // Bekleyen cevaplar ekranda hemen görünür.
  const local: Record<string, { result: InspectionResult; value: string }> = {};
  for (const op of pending.filter((o) => o.kind === 'inspection'))
    Object.assign(local, op.data.answers as object);
  const rows = ins.items.map((it) => ({ ...it, ...(local[it.id] ?? {}), waiting: !!local[it.id] }));
  const notOk = rows.filter((r) => r.result === 'NOT_OK').length;
  const unanswered = rows.filter((r) => !r.result).length;
  const sections = [...new Set(rows.map((r) => r.section))];
  const answer = (id: string, result: InspectionResult, value: string) =>
    submit({
      kind: 'inspection',
      path: `/work-orders/${w.id}/inspection`,
      method: 'PUT',
      data: { answers: { [id]: { result, value } } },
      label: id,
    });
  const editable = canAnswer && open;
  const elevator = w.elevators.find((x) => x.id === ins.elevatorId);

  return (
    <Card>
      <CardHeader
        title={t('title')}
        description={`${elevator ? `${elevator.name} · ` : ''}${tw(`driveType.${ins.driveType}`)}`}
        actions={
          <span className="flex flex-wrap gap-1.5">
            <Badge tone="success">
              {t('okCount', { count: rows.filter((r) => r.result === 'OK').length })}
            </Badge>
            {notOk > 0 && <Badge tone="danger">{t('notOkCount', { count: notOk })}</Badge>}
            {unanswered > 0 && <Badge>{t('unansweredCount', { count: unanswered })}</Badge>}
          </span>
        }
      />
      {notOk > 0 && !ins.override && (
        <div className="border-b border-line p-4">
          <Alert tone="danger">{t('notOkBlocks')}</Alert>
          {w.permissions.manage && open && (
            <Button variant="secondary" className="mt-3" onClick={() => setOverride(true)}>
              {t('override')}
            </Button>
          )}
        </div>
      )}
      {ins.override && (
        <div className="border-b border-line p-4">
          <Alert tone="warning">
            {t('overridden', {
              name: ins.override.by ? fullName(ins.override.by) : '—',
              reason: ins.override.reason,
            })}
          </Alert>
        </div>
      )}
      {sections.map((sec) => (
        <section key={sec} aria-label={tw(`section.${sec}`)}>
          <h3 className="bg-canvas px-4 py-2 text-xs font-semibold tracking-wide text-muted uppercase">
            {tw(`section.${sec}`)}
          </h3>
          <ul className="divide-y divide-line">
            {rows
              .filter((r) => r.section === sec)
              .map((r) => (
                <li
                  key={r.id}
                  className={cn(
                    'flex flex-col gap-2 px-4 py-3',
                    r.result === 'NOT_OK' && 'bg-danger-soft/40',
                  )}
                >
                  <p className="text-sm font-medium">
                    {r.title}
                    {r.waiting && (
                      <span className="ms-2">
                        <PendingMark />
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="radiogroup"
                      aria-label={r.title}
                      className="grid flex-1 grid-cols-3 gap-1.5 sm:max-w-sm"
                    >
                      {RESULTS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={r.result === k}
                          disabled={!editable}
                          onClick={() => void answer(r.id, k, r.value ?? '')}
                          className={cn(
                            'min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors disabled:cursor-default',
                            r.result === k
                              ? k === 'OK'
                                ? 'border-success bg-success text-white'
                                : k === 'NOT_OK'
                                  ? 'border-danger bg-danger text-white'
                                  : 'border-muted bg-muted text-white'
                              : 'border-line bg-surface text-ink',
                          )}
                        >
                          {tw(`inspectionResult.${k}`)}
                        </button>
                      ))}
                    </div>
                    {r.unit && (
                      <span className="flex items-center gap-1.5">
                        <Input
                          aria-label={t('valueOf', { title: r.title })}
                          inputMode="decimal"
                          defaultValue={r.value}
                          key={r.value}
                          disabled={!editable}
                          dir="ltr"
                          className="h-11 w-24! text-end tabular-nums"
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v !== (r.value ?? ''))
                              void answer(r.id, (r.result ?? 'OK') as InspectionResult, v);
                          }}
                        />
                        <span className="text-sm text-muted">{r.unit}</span>
                      </span>
                    )}
                  </div>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <div className="border-t border-line p-4">
        <p className="text-sm font-medium">{t('notifiedBody')}</p>
        {ins.notifiedBody ? (
          <div className="mt-1 text-sm text-muted">
            <p>
              {day(ins.notifiedBody.date)} · {ins.notifiedBody.bodyName} ·{' '}
              {tw(`nbResult.${ins.notifiedBody.result}`)}
            </p>
            {ins.notifiedBody.note && <p>{ins.notifiedBody.note}</p>}
            {ins.notifiedBody.documentFileId && (
              <MediaLink
                items={[{ url: fileUrl(w.id, ins.notifiedBody.documentFileId), label: t('document'), kind: 'file' }]}
                className="font-medium text-brand hover:underline"
              >
                {t('document')}
              </MediaLink>
            )}
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted">{t('notifiedBodyNone')}</p>
        )}
        {(w.permissions.field || w.permissions.deliver) &&
          [...FIELD_OPEN, 'COMPLETED'].includes(w.status) && (
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => setNbOpen(true)}>
              {ins.notifiedBody ? t('notifiedBodyEdit') : t('notifiedBodyAdd')}
            </Button>
          )}
      </div>
      <SimpleDialog
        open={override}
        onOpenChange={setOverride}
        title={t('override')}
        description={t('overrideText')}
        label={t('overrideReason')}
        kind="reason"
        confirmLabel={t('overrideConfirm')}
        onSubmit={async (reason) => {
          await post(`/work-orders/${w.id}/inspection/override`, { reason });
          refresh();
        }}
      />
      {nbOpen && <NotifiedBodyDialog w={w} onClose={() => setNbOpen(false)} />}
    </Card>
  );
}

function NotifiedBodyDialog({ w, onClose }: { w: WorkOrderDetail; onClose: () => void }) {
  const t = useTranslations('workOrders.inspection');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const refresh = useRefreshWorkOrder(w.id);
  const errorText = useErrorText();
  const nb = w.inspection?.notifiedBody;
  const [date, setDate] = useState(nb?.date ?? todayIso());
  const [bodyName, setBodyName] = useState(nb?.bodyName ?? '');
  const [result, setResult] = useState<string>(nb?.result ?? 'GREEN');
  const [note, setNote] = useState(nb?.note ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('notifiedBody')}
      description={t('notifiedBodyText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={bodyName.trim().length < 2 || !date}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const form = new FormData();
                form.append(
                  'data',
                  JSON.stringify({ date, bodyName: bodyName.trim(), result, note: note.trim() }),
                );
                if (file) form.append('document', file);
                await api(`/work-orders/${w.id}/inspection/notified-body`, { method: 'POST', form });
                refresh();
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('nbDate')}>
            {(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
          <Field label={t('nbResult')}>
            {(id) => (
              <Select id={id} value={result} onChange={(e) => setResult(e.target.value)}>
                {NOTIFIED_BODY_RESULTS.map((k) => (
                  <option key={k} value={k}>
                    {tw(`nbResult.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label={t('nbBody')}>
          {(id) => (
            <Input id={id} value={bodyName} onChange={(e) => setBodyName(e.target.value)} maxLength={200} />
          )}
        </Field>
        <Field label={t('nbNote')}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
            />
          )}
        </Field>
        <Field label={t('nbDocument')} hint={t('nbDocumentHint')}>
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
          )}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Saha kayıtları

const ENTRY_ICON: Record<WorkOrderEntry['kind'], ReactNode> = {
  ARRIVAL: <MapPin />,
  NOTE: <StickyNote />,
  EXTRA_WORK: <MessageSquareWarning />,
  STEP: <Check />,
  USAGE: <Package />,
  DISPATCH: <PackagePlus />,
  RETURN: <PackageMinus />,
  CUSTOMER_TASK: <UserCheck />,
  INSPECTION: <ClipboardCheck />,
  ADDENDUM: <FileText />,
};

type Line = { name?: string; quantity?: string | number; outOfQuote?: boolean };

/** İş emri kayıtları (yeniden eskiye): varış, adım, malzeme, ek iş, not, ek kayıt. Ek işten ek teklif hazırlanır. */
export function EntriesCard({ w, limit }: { w: WorkOrderDetail; limit?: number }) {
  const t = useTranslations('workOrders.entries');
  const tw = useTranslations('workOrders');
  const d = useDate();
  const can = useCan();
  const router = useRouter();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const stepTitle = new Map(w.steps.map((s) => [s.id, s.title]));
  const list = limit && !all ? w.entries.slice(0, limit) : w.entries;
  const canQuote =
    w.permissions.manage && can('quote.create') && [...FIELD_OPEN, 'COMPLETED'].includes(w.status);

  const body = (e: WorkOrderEntry): ReactNode => {
    const data = e.data as Record<string, unknown>;
    switch (e.kind) {
      case 'STEP':
        return (
          <>
            {t('step', {
              title: stepTitle.get(e.stepId ?? '') ?? '—',
              status: tw(`stepStatus.${(data.status as 'DONE') ?? 'DONE'}`),
            })}
            {data.reason ? ` · ${String(data.reason)}` : ''}
          </>
        );
      case 'ARRIVAL':
        return (
          <>
            {t(`arrival.${(data.method as 'QR') ?? 'QR'}`)}
            {e.locationStatus === 'FAR' ? ` · ${t('far', { distance: e.distanceM ?? 0 })}` : ''}
            {data.qrSkipReason ? ` · ${String(data.qrSkipReason)}` : ''}
          </>
        );
      case 'USAGE':
        return (
          <>
            {t('usage')}:{' '}
            {((data.parts as Line[]) ?? []).map((p, i) => (
              <span key={i}>
                {i > 0 ? ', ' : ''}
                {p.name} × {String(p.quantity)}
                {p.outOfQuote ? ` (${t('outOfQuote')})` : ''}
              </span>
            ))}
          </>
        );
      case 'DISPATCH':
      case 'RETURN':
        return (
          <>
            {t(e.kind === 'DISPATCH' ? 'dispatch' : 'return', { number: String(data.movementNumber ?? '') })}:{' '}
            {((data.lines as Line[]) ?? []).map((l) => `${l.name} × ${l.quantity}`).join(', ')}
            {e.text ? ` · ${e.text}` : ''}
          </>
        );
      case 'CUSTOMER_TASK':
        return t('task', { title: e.text, status: tw(`taskStatus.${(data.status as 'DONE') ?? 'DONE'}`) });
      case 'INSPECTION':
        return t('inspection', { count: Object.keys((data.answers as object) ?? {}).length });
      case 'EXTRA_WORK':
        return (
          <>
            <span className="font-medium text-warning">{t('extraWork')}: </span>
            {e.text}
          </>
        );
      case 'ADDENDUM':
        return (
          <>
            <span className="font-medium">{t('addendum')}: </span>
            {e.text}
          </>
        );
      default:
        return e.text;
    }
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      {w.entries.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">{t('empty')}</p>
      ) : (
        <ol className="divide-y divide-line">
          {list.map((e) => (
            <li
              key={e.id}
              className={cn('flex gap-3 px-4 py-3', e.kind === 'EXTRA_WORK' && 'bg-warning-soft/30')}
            >
              <span
                aria-hidden
                className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-canvas text-muted [&>svg]:size-4"
              >
                {ENTRY_ICON[e.kind]}
              </span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="break-words whitespace-pre-wrap">{body(e)}</p>
                <p className="text-[13px] text-muted">
                  {e.createdBy ? fullName(e.createdBy) : '—'} · {d.dateTime(e.occurredAt)}
                </p>
                <Photos workOrderId={w.id} ids={e.photoFileIds} />
                {e.kind === 'EXTRA_WORK' && canQuote && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    loading={busy === e.id}
                    onClick={async () => {
                      setBusy(e.id);
                      try {
                        const r = await post<{ quoteId: string; number: string }>(
                          `/work-orders/${w.id}/extra-quote`,
                          { entryId: e.id },
                        );
                        toast.success(t('extraQuoteCreated', { number: r.number }));
                        router.push(`/quotes/${r.quoteId}`);
                      } catch (err) {
                        toast.error(errorText(err));
                      } finally {
                        setBusy(null);
                      }
                    }}
                  >
                    <FilePlus2 className="size-4" aria-hidden />
                    {t('extraQuote')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {limit && !all && w.entries.length > limit && (
        <div className="border-t border-line p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            {t('showAll', { count: w.entries.length })}
          </Button>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Teslim

/** Bina yöneticisini tek dokunuşla arama. */
export function CallManager({ w, className }: { w: WorkOrderDetail; className?: string }) {
  const t = useTranslations('workOrders');
  const b = w.building;
  if (!b.managerPhone) return <p className={cn('text-sm text-muted', className)}>{t('noManagerPhone')}</p>;
  return (
    <a
      href={`tel:${b.managerPhone}`}
      className={cn(
        'flex min-h-12 items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2 font-medium text-brand',
        className,
      )}
    >
      <Phone className="size-5 shrink-0" aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span>{t('callManager')}</span>
        <span className="truncate text-[13px] font-normal text-muted">
          {b.managerName ? `${b.managerName} · ` : ''}
          <span dir="ltr">{formatPhone(b.managerPhone)}</span>
        </span>
      </span>
    </a>
  );
}

/**
 * Teslim formu: teslim alan, yönetici bilgilendirildi (zorunlu), imza (zorunlu değil; yoksa gerekçe),
 * garanti süresi ve not. Çekim gerektirir (imza ve tutanak sunucuda hazırlanır).
 */
export function DeliverForm({
  w,
  onDone,
  footer,
}: {
  w: WorkOrderDetail;
  onDone: () => void;
  footer?: (submit: ReactNode) => ReactNode;
}) {
  const t = useTranslations('workOrders.delivery');
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const settings = useQuery({
    queryKey: ['work-order-settings'],
    queryFn: () => api<WorkOrderSettingsView>('/settings/work-orders'),
    staleTime: 60_000,
  });
  const [receiverName, setReceiverName] = useState(w.building.managerName ?? '');
  const [signature, setSignature] = useState<string | null>(null);
  const [missingReason, setMissingReason] = useState('');
  const [informed, setInformed] = useState(false);
  const [months, setMonths] = useState<string>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const monthsValue = months || String(settings.data?.warrantyMonths ?? 24);
  const ready =
    receiverName.trim().length >= 2 &&
    informed &&
    (!!signature || missingReason.trim().length >= 3) &&
    /^\d{1,3}$/.test(monthsValue) &&
    Number(monthsValue) <= 120;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append(
        'data',
        JSON.stringify({
          receiverName: receiverName.trim(),
          managerInformed: true,
          signatureMissingReason: signature ? '' : missingReason.trim(),
          warrantyMonths: Number(monthsValue),
          note: note.trim(),
        }),
      );
      if (signature) form.append('signature', await (await fetch(signature)).blob(), 'imza.png');
      const r = await api<WorkOrderDetail & { smsSent: boolean }>(`/work-orders/${w.id}/deliver`, {
        method: 'POST',
        form,
      });
      toast.success(r.smsSent ? t('doneSms', { number: w.number }) : t('done', { number: w.number }));
      refresh();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const button = (
    <Button
      className="h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm"
      loading={busy}
      disabled={!ready}
      onClick={submit}
    >
      <Check className="size-5" aria-hidden />
      {t('confirm')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <Field label={t('receiverName')}>
        {(id) => (
          <Input
            id={id}
            value={receiverName}
            onChange={(e) => setReceiverName(e.target.value)}
            maxLength={120}
            autoComplete="off"
          />
        )}
      </Field>
      <CallManager w={w} />
      <button
        type="button"
        role="switch"
        aria-checked={informed}
        onClick={() => setInformed(!informed)}
        className={cn(
          'flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 text-start font-medium transition-colors',
          informed
            ? 'border-success bg-success-soft text-success'
            : 'border-warning/50 bg-warning-soft text-ink',
        )}
      >
        <Check className={cn('size-5 shrink-0', informed ? 'text-success' : 'text-muted')} aria-hidden />
        {t('managerInformed')}
      </button>
      <div>
        <p className="mb-2 text-sm font-medium">{t('signature')}</p>
        <SignaturePad value={signature} onChange={setSignature} label={t('signature')} />
      </div>
      {!signature && (
        <Field label={t('missingReason')} hint={t('missingReasonHint')}>
          {(id, d) => (
            <Textarea
              id={id}
              aria-describedby={d}
              rows={2}
              value={missingReason}
              onChange={(e) => setMissingReason(e.target.value)}
              maxLength={300}
            />
          )}
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <Field label={t('warrantyMonths')}>
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              value={monthsValue}
              onChange={(e) => setMonths(e.target.value.replace(/\D/g, ''))}
              dir="ltr"
              className="text-end"
            />
          )}
        </Field>
        <Field label={t('note')}>
          {(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />}
        </Field>
      </div>
      {!ready && <p className="text-[13px] text-muted">{t('needs')}</p>}
      {error && <Alert>{error}</Alert>}
      {footer ? footer(button) : <div className="flex justify-end">{button}</div>}
    </div>
  );
}

/** Teslim bilgisi (salt okunur): tutanak PDF'i, imza/gerekçe, garanti, yönetici onayı. */
export function DeliveryCard({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.delivery');
  const d = useDate();
  const day = useDay();
  const can = useCan();
  const x = w.delivery;
  if (!x) return null;
  return (
    <Card>
      <CardHeader
        title={t('title')}
        actions={
          <PdfButton size="sm" url={`/api/v1/work-orders/${w.id}/delivery-pdf`} filename={`${w.number}-teslim-tutanagi.pdf`} label={t('pdf')} />
        }
      />
      <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted">{t('deliveredAt')}</dt>
          <dd>
            {d.dateTime(x.deliveredAt)}
            {x.deliveredBy ? ` · ${fullName(x.deliveredBy)}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t('receiverName')}</dt>
          <dd>{x.receiverName}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('signatureShort')}</dt>
          <dd>{x.signed ? t('signed') : t('unsigned', { reason: x.signatureMissingReason })}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('warrantyUntil')}</dt>
          <dd>{day(x.warrantyUntil)}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('ack')}</dt>
          <dd>
            {x.ack
              ? t('ackBy', { name: x.ack.by ? fullName(x.ack.by) : '—', time: d.dateTime(x.ack.at) })
              : t('ackWaiting')}
          </dd>
        </div>
        {x.managerSmsAt && (
          <div>
            <dt className="text-muted">{t('sms')}</dt>
            <dd>{d.dateTime(x.managerSmsAt)}</dd>
          </div>
        )}
        {x.note && (
          <div className="sm:col-span-2">
            <dt className="text-muted">{t('note')}</dt>
            <dd className="whitespace-pre-wrap">{x.note}</dd>
          </div>
        )}
        {w.maintenanceQuoteId && can('quote.read') && (
          <div className="sm:col-span-2">
            <a
              href={`/quotes/${w.maintenanceQuoteId}`}
              className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline"
            >
              <RotateCcw className="size-4" aria-hidden />
              {t('maintenanceQuote')}
            </a>
          </div>
        )}
      </dl>
    </Card>
  );
}

/** Renk noktası olmayan basit renk kutusu (ayarlar ve teklif seçicisi için). */
export const en81Swatch = (c: keyof typeof EN81_DOT) => EN81_DOT[c];

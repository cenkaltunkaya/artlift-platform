'use client';
import { unansweredItems, type Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Clock, FileText, Navigation, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { ChecklistEditor } from '@/components/maintenance/checklist';
import { SignaturePad } from '@/components/maintenance/signature-pad';
import { MaintenanceStatusBadge } from '@/components/maintenance/status';
import { BackLink } from '@/components/registry/back-link';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { compressImage, completeOrQueue, loadDraft, saveDraft, type Draft, type MaintenanceDetail, elevatorLabel } from '@/lib/maintenance';
import { useMe } from '@/lib/session';

const PHOTO_MAX = 3;

function Form({ m }: { m: MaintenanceDetail }) {
  const t = useTranslations('field.form');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [draft, setDraft] = useState<Draft>(() => loadDraft(m.id));
  const [storageFull, setStorageFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState('1');
  const fileInput = useRef<HTMLInputElement>(null);
  const checklist = (m.checklist ?? []) as Checklist;
  const missing = unansweredItems(checklist, draft.answers);
  const total = checklist.reduce((a, g) => a + g.items.length, 0);

  // Her değişiklik telefona yazılır: uygulama kapansa veya çekim gitse de form kaybolmaz.
  useEffect(() => {
    setStorageFull(!saveDraft(m.id, draft));
  }, [m.id, draft]);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const signatureOk = draft.unsigned ? draft.signatureMissingReason.trim().length >= 3 : !!draft.signature && draft.signerName.trim().length >= 2;
  const ready = missing.length === 0 && signatureOk;

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const room = PHOTO_MAX - draft.photos.length;
    const next: string[] = [];
    for (const f of [...files].slice(0, room)) {
      try {
        next.push(await compressImage(f));
      } catch {
        toast.error(t('photoError'));
      }
    }
    update({ photos: [...draft.photos, ...next] });
    if (fileInput.current) fileInput.current.value = '';
  };

  const finish = async () => {
    setBusy(true);
    try {
      const r = await completeOrQueue(m.id, draft, elevatorLabel(m.elevator));
      void qc.invalidateQueries({ queryKey: ['maintenance'] });
      if (r.queued) toast.warning(t('queued'));
      else toast.success(t('done', { number: r.number ?? '' }));
      router.replace(r.queued ? '/field' : `/field/${m.id}`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      {dialog}
      <section aria-labelledby="checklist-title">
        <div className="mb-2 flex items-end justify-between gap-2">
          <h2 id="checklist-title" className="text-base font-semibold">
            {t('checklist')}
          </h2>
          <span className={missing.length ? 'text-sm text-muted' : 'text-sm font-medium text-success'}>{t('progress', { done: total - missing.length, total })}</span>
        </div>
        <ChecklistEditor checklist={checklist} answers={draft.answers} onChange={(answers) => update({ answers })} />
      </section>

      <Card>
        <CardHeader title={t('parts')} description={t('partsHint')} />
        <div className="flex flex-col gap-3 p-4">
          {draft.parts.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {draft.parts.map((p, i) => (
                <li key={i} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="flex-1">{p.name}</span>
                  <span className="text-muted tabular-nums">× {p.quantity}</span>
                  <Button size="sm" variant="ghost" aria-label={t('removePart', { name: p.name })} onClick={() => update({ parts: draft.parts.filter((_, j) => j !== i) })}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input aria-label={t('partName')} placeholder={t('partName')} value={partName} onChange={(e) => setPartName(e.target.value)} className="flex-1" />
            <Input aria-label={t('partQty')} type="number" inputMode="decimal" min={1} value={partQty} onChange={(e) => setPartQty(e.target.value)} className="w-20!" />
            <Button
              variant="secondary"
              aria-label={t('addPart')}
              disabled={!partName.trim() || !(Number(partQty) > 0)}
              onClick={() => {
                update({ parts: [...draft.parts, { name: partName.trim(), quantity: Number(partQty) }] });
                setPartName('');
                setPartQty('1');
              }}
            >
              <Plus className="size-4" aria-hidden />
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title={t('photos', { max: PHOTO_MAX })} />
        <div className="flex flex-col gap-3 p-4">
          {draft.photos.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {draft.photos.map((p, i) => (
                <div key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p} alt={t('photoAlt', { n: i + 1 })} className="aspect-square w-full rounded-lg object-cover" />
                  <button
                    type="button"
                    aria-label={t('removePhoto', { n: i + 1 })}
                    onClick={() => update({ photos: draft.photos.filter((_, j) => j !== i) })}
                    className="absolute end-1 top-1 flex size-7 items-center justify-center rounded-full bg-ink/70 text-white"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          )}
          <input ref={fileInput} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => void addPhotos(e.target.files)} />
          <Button variant="secondary" disabled={draft.photos.length >= PHOTO_MAX} onClick={() => fileInput.current?.click()}>
            <Camera className="size-4" aria-hidden />
            {t('addPhoto')}
          </Button>
          {storageFull && <Alert tone="warning">{t('storageFull')}</Alert>}
        </div>
      </Card>

      <Card className="p-4">
        <Field label={t('note')}>{(id) => <Textarea id={id} rows={3} value={draft.note} placeholder={t('notePlaceholder')} onChange={(e) => update({ note: e.target.value })} />}</Field>
      </Card>

      <Card>
        <CardHeader title={t('signature')} description={t('signatureHint')} />
        <div className="flex flex-col gap-4 p-4">
          {!draft.unsigned && (
            <>
              <SignaturePad value={draft.signature} onChange={(signature) => update({ signature })} label={t('signature')} />
              <Field label={t('signerName')}>{(id) => <Input id={id} value={draft.signerName} onChange={(e) => update({ signerName: e.target.value })} autoComplete="off" />}</Field>
            </>
          )}
          <Checkbox label={t('unsigned')} checked={draft.unsigned} onChange={(e) => update({ unsigned: e.target.checked })} />
          {draft.unsigned && (
            <Field label={t('unsignedReason')} hint={t('unsignedHint')}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={draft.signatureMissingReason} onChange={(e) => update({ signatureMissingReason: e.target.value })} />}
            </Field>
          )}
        </div>
      </Card>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 p-3 backdrop-blur lg:ps-68">
        <div className="mx-auto flex max-w-6xl flex-col gap-1.5">
          {!ready && <p className="text-center text-[13px] text-muted">{missing.length ? t('missing', { count: missing.length }) : t('needSignature')}</p>}
          <Button
            className="h-12 w-full text-base"
            disabled={!ready}
            loading={busy}
            onClick={() => confirm({ title: t('complete'), description: t('completeConfirm'), confirmLabel: t('complete'), run: finish })}
          >
            <CheckCircle2 className="size-5" aria-hidden />
            {t('complete')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function FieldMaintenancePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('field');
  const me = useMe();
  const d = useDate();
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const q = useQuery({ queryKey: ['maintenance', id], queryFn: () => api<MaintenanceDetail>(`/maintenance/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/field" className="text-brand hover:underline">{t('title')}</Link>} />;
  const m = q.data;
  const b = m.elevator.building;
  const mineActive = m.status === 'IN_PROGRESS' && m.performedBy?.id === me.user.id;

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div>
        <BackLink href="/field">{t('title')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight">
          {elevatorLabel(m.elevator)}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{m.elevator.code}</span>·<span>{b.customer.name}</span>
          <MaintenanceStatusBadge status={m.status} />
        </p>
      </div>
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Clock className="size-5 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-muted">{t('startedAt')}</p>
          <p className="font-medium tabular-nums">{d.dateTime(m.startedAt)}</p>
        </div>
        {b.latitude !== null && b.longitude !== null && (
          <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium text-brand">
            <Navigation className="size-4" aria-hidden />
            {t('directions')}
          </a>
        )}
        {mineActive && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              confirm({
                title: t('active.cancel'),
                description: t('active.cancelConfirm'),
                confirmLabel: t('active.cancel'),
                danger: true,
                run: async () => {
                  try {
                    await post(`/maintenance/${id}/cancel`);
                    void qc.invalidateQueries({ queryKey: ['maintenance'] });
                    router.replace('/field');
                  } catch (e) {
                    toast.error(errorText(e));
                  }
                },
              })
            }
          >
            {t('active.cancel')}
          </Button>
        )}
      </Card>
      {m.locationStatus === 'FAR' && <Alert tone="warning">{t('scan.far', { distance: m.distanceM ?? 0 })}</Alert>}

      {mineActive ? (
        <Form m={m} />
      ) : m.status === 'COMPLETED' ? (
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          <CheckCircle2 className="size-10 text-success" aria-hidden />
          <p className="font-semibold">{t('completed', { number: m.number ?? '' })}</p>
          <p className="text-sm text-muted">{d.dateTime(m.completedAt)}</p>
          <a href={`/api/v1/maintenance/${m.id}/pdf`} target="_blank" rel="noreferrer">
            <Button variant="secondary">
              <FileText className="size-4" aria-hidden />
              {t('pdf')}
            </Button>
          </a>
        </Card>
      ) : (
        <Alert tone="warning">{t('notYours')}</Alert>
      )}
    </div>
  );
}

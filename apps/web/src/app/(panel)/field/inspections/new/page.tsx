'use client';
import { INSPECTION_FILE_MAX, LABEL_COLORS } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, CloudUpload, Send, ShieldCheck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BodySelect, useDistrictBody } from '@/components/inspections/appointment-dialogs';
import { ColorPicker } from '@/components/inspections/badges';
import { BackLink } from '@/components/registry/back-link';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { clearRecordDraft, loadRecordDraft, saveRecordDraft, submitRecord, type RecordDraft } from '@/lib/inspections';
import { compressImage } from '@/lib/maintenance';
import { todayIso } from '@/lib/quotes';
import type { Elevator } from '@/lib/types';
import { newClientId } from '@/lib/work-orders';

const fresh = (): RecordDraft => ({ clientId: newClientId(), kind: 'ANNUAL', inspectedOn: todayIso(), labelColor: null, bodyName: '', reportNo: '', note: '', photos: [] });

/**
 * Sahadan denetim sonucu (telefon, tek el): büyük renk düğmeleri, tarih (bugün), kamera ile en az bir fotoğraf.
 * Kuruluş ve rapor no isteğe bağlı; kusurları ofis sonradan girer. Form telefonda taslak olarak kalır;
 * çekim yoksa kayıt telefonda bekler ve çekim gelince bir kez gönderilir (aynı clientId).
 */
function RecordForm({ elevatorId }: { elevatorId: string }) {
  const t = useTranslations('inspections.field');
  const ti = useTranslations('inspections');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const camera = useRef<HTMLInputElement>(null);
  const elevator = useQuery({ queryKey: ['elevator', elevatorId], queryFn: () => api<Elevator>(`/elevators/${elevatorId}`), retry: false });
  const [d, setD] = useState<RecordDraft | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ queued: boolean; number?: string } | null>(null);
  const [stored, setStored] = useState(true);

  useEffect(() => setD({ ...fresh(), ...(loadRecordDraft(elevatorId) ?? {}) }), [elevatorId]);
  // Binanın ilçesine bağlı muayene kuruluşu boş taslağa kendiliğinden gelir (ofis yine değiştirebilir).
  useDistrictBody(elevator.data?.building.district, d ? d.bodyName : null, (v) => setD((cur) => (cur ? { ...cur, bodyName: v } : cur)));
  useEffect(() => {
    if (d && !done) setStored(saveRecordDraft(elevatorId, d));
  }, [d, elevatorId, done]);

  if (!d) return <Skeleton className="h-96" />;
  const update = (p: Partial<RecordDraft>) => setD({ ...d, ...p });
  const name = elevator.data ? `${elevator.data.building.name} – ${elevator.data.name} (${elevator.data.code})` : elevatorId.slice(0, 8);

  if (done)
    return (
      <Card className="flex flex-col items-center gap-3 p-6 text-center">
        {done.queued ? <CloudUpload className="size-10 text-warning" aria-hidden /> : <CheckCircle2 className="size-10 text-success" aria-hidden />}
        <p className="text-lg font-semibold">{done.queued ? t('queuedTitle') : t('sentTitle', { number: done.number ?? '' })}</p>
        <p className="text-sm text-muted">{done.queued ? t('queuedText') : t('sentText')}</p>
        <p className="rounded-md bg-warning-soft px-2 py-1 text-sm font-medium text-warning">{ti('status.PENDING_APPROVAL')}</p>
        <LinkButton href="/field/inspections" className="mt-2 h-12 w-full">
          {t('backToList')}
        </LinkButton>
      </Card>
    );

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const f of [...files].slice(0, INSPECTION_FILE_MAX - d.photos.length)) {
      try {
        next.push(await compressImage(f));
      } catch {
        toast.error(t('photoError'));
      }
    }
    setD((cur) => (cur ? { ...cur, photos: [...cur.photos, ...next] } : cur));
    if (camera.current) camera.current.value = '';
  };

  const ready = !!d.labelColor && /^\d{4}-\d{2}-\d{2}$/.test(d.inspectedOn) && d.photos.length > 0;
  const send = async () => {
    if (!ready || !d.labelColor) return;
    setBusy(true);
    try {
      const r = await submitRecord({
        clientId: d.clientId,
        elevatorId,
        label: name,
        data: { elevatorId, kind: d.kind, inspectedOn: d.inspectedOn, labelColor: d.labelColor, bodyName: d.bodyName.trim(), reportNo: d.reportNo.trim(), note: d.note.trim() },
        photos: d.photos,
      });
      clearRecordDraft(elevatorId);
      setDone(r);
      void qc.invalidateQueries({ queryKey: ['inspections'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div>
        <BackLink href="/field/inspections">{t('title')}</BackLink>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ShieldCheck className="size-6 text-brand" aria-hidden />
          {t('formTitle')}
        </h1>
        <p className="mt-1 text-sm text-muted">{name}</p>
      </div>
      {elevator.isError && <Alert tone="warning">{t('offlineElevator')}</Alert>}
      {!stored && <Alert tone="warning">{t('draftFull')}</Alert>}

      <Card className="flex flex-col gap-3 p-4">
        <p className="text-[15px] font-semibold">{t('color')}</p>
        <ColorPicker label={t('color')} options={LABEL_COLORS} value={d.labelColor} onChange={(c) => update({ labelColor: c })} big />
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <Field label={t('date')}>
          {(id) => <Input id={id} type="date" className="h-12" max={todayIso()} value={d.inspectedOn} onChange={(e) => update({ inspectedOn: e.target.value })} />}
        </Field>
        <div role="radiogroup" aria-label={t('kind')} className="grid grid-cols-2 gap-2">
          {(['ANNUAL', 'FOLLOW_UP'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={d.kind === k} onClick={() => update({ kind: k })} className={cn('h-12 rounded-lg border-2 text-sm font-medium', d.kind === k ? 'border-brand bg-brand-soft' : 'border-line')}>
              {ti(`kind.${k}`)}
            </button>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <p className="text-[15px] font-semibold">
          {t('photos')} <span className="text-sm font-normal text-muted">{t('photosHint', { count: d.photos.length, max: INSPECTION_FILE_MAX })}</span>
        </p>
        {d.photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {d.photos.map((p, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p} alt={t('photoN', { n: i + 1 })} className="aspect-square w-full rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label={t('removePhoto', { n: i + 1 })}
                  onClick={() => update({ photos: d.photos.filter((_, j) => j !== i) })}
                  className="absolute end-1 top-1 flex size-9 items-center justify-center rounded-full bg-night/70 text-white"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <input ref={camera} type="file" accept="image/*" capture="environment" multiple className="hidden" aria-hidden tabIndex={-1} data-testid="inspection-camera" onChange={(e) => void addPhotos(e.target.files)} />
        <Button variant="secondary" className="h-14 text-[15px]" disabled={d.photos.length >= INSPECTION_FILE_MAX} onClick={() => camera.current?.click()}>
          <Camera className="size-5" aria-hidden />
          {t('takePhoto')}
        </Button>
      </Card>

      {more ? (
        <Card className="flex flex-col gap-3 p-4">
          <Field label={t('body')}>{(id) => <BodySelect id={id} className="h-12" value={d.bodyName} onChange={(v) => update({ bodyName: v })} />}</Field>
          <Field label={t('reportNo')}>{(id) => <Input id={id} className="h-12" value={d.reportNo} maxLength={80} onChange={(e) => update({ reportNo: e.target.value })} />}</Field>
          <Field label={t('note')}>{(id) => <Textarea id={id} rows={2} value={d.note} maxLength={2000} onChange={(e) => update({ note: e.target.value })} />}</Field>
        </Card>
      ) : (
        <Button variant="ghost" className="h-12" onClick={() => setMore(true)}>
          {t('more')}
        </Button>
      )}

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        {!ready && <p className="mb-2 text-center text-[13px] text-muted">{t('required')}</p>}
        <Button className="h-14 w-full text-base" loading={busy} disabled={!ready} onClick={send}>
          <Send className="size-5" aria-hidden />
          {t('send')}
        </Button>
      </div>
    </div>
  );
}

function Page() {
  const t = useTranslations('inspections.field');
  const params = useSearchParams();
  const id = params.get('elevator');
  if (!id) return <EmptyState title={t('pickElevator')} action={<LinkButton href="/field/inspections">{t('backToList')}</LinkButton>} />;
  return <RecordForm elevatorId={id} />;
}

export default function FieldInspectionNewPage() {
  return (
    <Suspense>
      <Page />
    </Suspense>
  );
}

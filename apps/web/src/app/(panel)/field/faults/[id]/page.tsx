'use client';
import { FAULT_CAUSES, RUN_STATES, type Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Car,
  CheckCircle2,
  ChevronDown,
  Eye,
  Hand,
  HandCoins,
  Navigation,
  Phone,
  QrCode,
  TriangleAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { FaultFlags, FaultStatusBadge } from '@/components/faults/badges';
import { CompleteBar, MANAGER_CARD_ID, ManagerCard, managerReady, NoteCard, PartsCard, PHOTO_MAX, PhotosCard } from '@/components/field/form-parts';
import { FaultQuotesCard } from '@/components/faults/parts-progress';
import { ApprovedPartsNote, FieldPartRequestsCard, PartRequestComposer } from '@/components/part-requests/field';
import { BackLink } from '@/components/registry/back-link';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button, LinkButton } from '@/components/ui/button';
import { useTabletScreen } from '@/components/ui/accordion';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { formatPhone, useDate } from '@/lib/format';
import { fetchFault, type FaultDetail } from '@/lib/faults';
import { completeOrQueue, elevatorLabel, useFieldDraft, type Draft } from '@/lib/maintenance';
import { isNetworkError, submitAction } from '@/lib/field-actions';
import { offlineToast, useOffline } from '@/lib/offline';
import { NeedsInternet } from '@/components/offline-hint';
import { PENDING_REQUEST } from '@/lib/part-requests';
import { useCan, useMe } from '@/lib/session';
import { PdfButton } from '@/components/pdf-actions';
import { canMarkRescued, RescueButton, RescuedNote } from '@/components/faults/rescue';

/** Tekli seçim düğmeleri (asansör durumu, arıza sebebi). */
function Choice<T extends string>({ label, options, value, onChange, text }: { label: string; options: readonly T[]; value: T | null; onChange: (v: T) => void; text: (v: T) => string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold">{label}</legend>
      {/* Telefonda da yan yana üçlü seçim (ekran-telefon-06): alt alta üç büyük düğme formu uzatıyordu. */}
      <div className="grid grid-cols-3 gap-2" role="radiogroup">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            onClick={() => onChange(o)}
            className={cn('min-h-12 rounded-lg border px-1.5 py-1 text-[0.8125rem] font-medium leading-tight sm:px-3 sm:text-sm', value === o ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line bg-surface')}
          >
            {text(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Telefonda kapalı başlayan bölüm (ekran-telefon-06): çoğu arızada parça ve fotoğraf girilmez; başlığa dokununca
 * açılır. İçi doluysa (ör. onaylı parçalar hazır geldiyse) açık gelir. Tablet ve bilgisayarda hep açıktır.
 */
function PhoneFold({ title, filled, children }: { title: string; filled: boolean; children: ReactNode }) {
  const tablet = useTabletScreen();
  const [open, setOpen] = useState(false);
  if (tablet || open || filled) return <>{children}</>;
  return (
    <button type="button" aria-expanded={false} onClick={() => setOpen(true)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line bg-surface px-5 text-start text-base font-semibold">
      <span className="min-w-0 flex-1">{title}</span>
      <ChevronDown className="size-5 shrink-0 text-muted" aria-hidden />
    </button>
  );
}

function Form({ f }: { f: FaultDetail }) {
  const t = useTranslations('fieldFaults.form');
  const tf = useTranslations('faults');
  const tform = useTranslations('field.form');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const tp = useTranslations('partRequests.field');
  // Ek istekler 1: onaylanan parçalar kapatma formunda hazır gelir (talep başına bir kez; teknisyen azaltabilir/silebilir).
  const withApproved = (d: Draft): Draft => {
    const done = new Set(d.approvedPrefill ?? []);
    const fresh = (f.approvedParts ?? []).filter((p) => !done.has(p.partRequestId));
    if (!fresh.length) return d;
    return {
      ...d,
      parts: [...d.parts, ...fresh.map((p) => ({ materialId: p.materialId, name: p.name, quantity: p.quantity, unit: p.unit }))],
      approvedPrefill: [...done, ...new Set(fresh.map((p) => p.partRequestId))],
    };
  };
  const { draft, setDraft, storageFull } = useFieldDraft(f.id, 'fault', withApproved);
  // Form açıkken onay gelirse (ekran yenilenince) yeni onaylı parçalar da eklenir.
  useEffect(() => {
    setDraft((d) => withApproved(d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.approvedParts]);
  const prefilled = (f.approvedParts ?? []).length;
  const requests = f.partRequests ?? [];
  const pending = requests.some((r) => PENDING_REQUEST.includes(r.status));
  // Müşteri reddettiyse (onaylı talep yoksa) parçasız kapatılır ve not zorunludur (sunucu da denetler).
  const rejected = requests.some((r) => r.status === 'REJECTED') && !requests.some((r) => r.status === 'APPROVED' || r.status === 'INSTALLED');
  const [busy, setBusy] = useState(false);
  const items = ((f.checklist ?? []) as Checklist).flatMap((g) => g.items);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const toggle = (id: string) => update({ faultyItems: draft.faultyItems.includes(id) ? draft.faultyItems.filter((x) => x !== id) : [...draft.faultyItems, id] });
  const noteMissing = rejected && draft.note.trim().length < 3;
  const ready = !!draft.runState && !!draft.cause && managerReady(draft) && !noteMissing;

  const finish = async (closeWithPendingParts = pending) => {
    setBusy(true);
    try {
      const r = await completeOrQueue(f.id, { ...draft, closeWithPendingParts }, elevatorLabel(f.elevator), 'fault');
      void qc.invalidateQueries({ queryKey: ['faults'] });
      if (r.queued) offlineToast(tform('queued'));
      else toast.success(t('done', { number: r.number ?? '' }));
      router.replace(r.queued ? '/field/faults' : `/field/faults/${f.id}`);
    } catch (e) {
      // Sunucu onay bekleyen talep gördüyse (ekran eski kaldıysa) teknisyene sorulur: "yine de kapat".
      if (e instanceof ApiError && e.code === 'PARTS_REQUEST_PENDING')
        confirm({ title: tp('pendingCloseTitle'), description: tp('pendingCloseText'), confirmLabel: tp('closeAnyway'), danger: true, run: () => finish(true) });
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      {dialog}
      <Card>
        <CardHeader title={t('checklist')} description={t('checklistHint')} />
        {/* İki sütunlu kutucuklar (ekran-telefon-06): 15 satırlık tek sütun liste telefonda bir ekrandan uzundu. */}
        <ul className="grid grid-cols-2 gap-2 p-3">
          {items.map((it) => {
            const on = draft.faultyItems.includes(it.id);
            return (
              <li key={it.id} className="flex">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(it.id)}
                  className={cn(
                    'flex min-h-12 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-start text-[0.8125rem] leading-tight',
                    on ? 'border-danger bg-danger-soft font-semibold text-danger' : 'border-line',
                  )}
                >
                  <span className="min-w-0 flex-1 break-words">{it.title}</span>
                  {on && <TriangleAlert className="size-4 shrink-0" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="flex flex-col gap-5 p-4">
        <Choice label={t('runState')} options={rejected ? (['NOT_WORKING', 'WAITING_PARTS', 'WORKING'] as const) : RUN_STATES} value={draft.runState} onChange={(runState) => update({ runState })} text={(v) => tf(`runState.${v}`)} />
        <Choice label={t('cause')} options={FAULT_CAUSES} value={draft.cause} onChange={(cause) => update({ cause })} text={(v) => tf(`cause.${v}`)} />
      </Card>
      <ApprovedPartsNote count={prefilled} />
      {rejected && <Alert tone="warning">{tp('rejectedNote')}</Alert>}
      <PhoneFold title={tform('parts')} filled={draft.parts.length > 0}>
        <PartsCard draft={draft} update={update} elevatorId={f.elevator.id} />
      </PhoneFold>
      <PhoneFold title={tform('photos', { max: PHOTO_MAX })} filled={draft.photos.length > 0}>
        <PhotosCard draft={draft} update={update} storageFull={storageFull} />
      </PhoneFold>
      <NoteCard draft={draft} update={update} />
      <ManagerCard draft={draft} update={update} manager={{ name: f.elevator.building.managerName, phone: f.elevator.building.managerPhone }} />
      <CompleteBar
        ready={ready}
        busy={busy}
        label={t('complete')}
        hint={!draft.runState || !draft.cause ? t('needChoices') : noteMissing ? tp('rejectedNote') : tform('needManager')}
        hintTarget={draft.runState && draft.cause && !noteMissing ? MANAGER_CARD_ID : undefined}
        onComplete={() =>
          pending
            ? confirm({ title: tp('pendingCloseTitle'), description: tp('pendingCloseText'), confirmLabel: tp('closeAnyway'), danger: true, run: () => finish(true) })
            : confirm({ title: t('complete'), description: t('completeConfirm'), confirmLabel: t('complete'), run: () => finish(false) })
        }
      />
    </div>
  );
}

export default function FieldFaultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('fieldFaults');
  const me = useMe();
  const can = useCan();
  const d = useDate();
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const tp = useTranslations('partRequests.field');
  const to = useTranslations('offline');
  const offline = useOffline();
  const [composing, setComposing] = useState(false);
  // Tek adımlık düğmeler (Gördüm, Yola çıktım, Üstlen): yanıt gelene kadar kilitlenir; yavaş çekimde ikinci basış
  // sunucuya ikinci kayıt göndermesin (hiz-erisilebilirlik-13). Ref: iki hızlı dokunuş aynı çizimde de yakalanır.
  const [acting, setActing] = useState<string | null>(null);
  const actingRef = useRef(false);
  // Talep durumu canlı görünsün: onay beklerken sık yenilenir.
  const tm = useTranslations('mobile.field.mobileFault');
  // Tur 6 (hata 1): başka arızada sahadayken yeni arızaya varılamaz; önceden söylenir (telefon uygulamasıyla aynı metin).
  const mineQ = useQuery({ queryKey: ['faults', 'mine'], queryFn: () => api<{ active: { id: string; number: string; awaitingParts?: boolean } | null }>('/faults/mine') });
  const q = useQuery({
    queryKey: ['faults', id],
    queryFn: () => fetchFault(id),
    refetchInterval: (query) => ((query.state.data?.partRequests ?? []).some((r) => PENDING_REQUEST.includes(r.status)) ? 15_000 : false),
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/field/faults" className="text-brand hover:underline">{t('title')}</Link>} />;
  const f = q.data;
  const b = f.elevator.building;
  const mine = f.assignee?.id === me.user.id;
  const active = mineQ.data?.active;
  const other = active && active.id !== f.id ? active : null;

  const act = async (path: string, after?: () => void) => {
    if (actingRef.current) return;
    actingRef.current = true;
    setActing(path);
    try {
      await post(path);
      // Liste tazelenene kadar düğme kilitli kalır (tazelenince düğmenin yerine sonuç yazısı gelir).
      await qc.invalidateQueries({ queryKey: ['faults'] });
      after?.();
    } catch (e) {
      // Bu işlemler (üstlenme, gördüm, yola çıktım, varışı geri alma) çekim ister.
      toast.error(isNetworkError(e) ? to('needsInternet') : errorText(e));
    } finally {
      actingRef.current = false;
      setActing(null);
    }
  };
  /** Sahadan ayrılma: çekim yoksa kuyruğa girer (tekil kimlikle), internet gelince gider. */
  const leaveSite = async (faultId: string, label: string, after: () => void) => {
    try {
      const r = await submitAction({ kind: 'leaveSite', path: `/faults/${faultId}/leave-site`, body: { at: new Date().toISOString() }, label, refId: faultId });
      void qc.invalidateQueries({ queryKey: ['faults'] });
      if (r.queued) toast.warning(to('queued'));
      else after();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div>
        <BackLink href="/field/faults">{t('title')}</BackLink>
        <h1 className="title-record">{elevatorLabel(f.elevator)}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{f.number}</span>·<span>{b.customer.name}</span>
          {/* Tur 6: "Yola çıktım"dan sonra "Yolda" (telefonla aynı); "Sonra döneceğim"den sonra yine "Atandı". */}
          {f.status === 'ASSIGNED' && f.departedAt && !f.leftSiteAt ? <Badge tone="brand">{t('onTheWay')}</Badge> : <FaultStatusBadge status={f.status} />}
          <FaultFlags f={f} />
        </p>
      </div>
      {/* Tablet ve bilgisayarda iki sütun (denetim 24.12.2026, ekran-tablet-10): solda arıza bilgisi, teklif ve parça
          talepleri; sağda yapılacak işlem ve kapatma formu. Telefonda sıra eskisi gibi (order ile) tek sütun. */}
      <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start md:gap-5">
      <div className="flex flex-col gap-4 max-md:contents md:sticky md:top-20">
      <Card className="flex flex-col gap-3 p-4">
        <p className="font-medium">{f.description || t('noDescription')}</p>
        <p className="text-[0.8125rem] text-muted">
          {t('opened', { time: d.dateTime(f.createdAt) })}
          {f.reporterName ? ` · ${f.reporterName}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          {f.reporterPhone && (
            <a href={`tel:${f.reporterPhone}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium text-brand" dir="ltr">
              <Phone className="size-4" aria-hidden />
              {formatPhone(f.reporterPhone)}
            </a>
          )}
          {b.latitude !== null && b.longitude !== null && (
            <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium text-brand">
              <Navigation className="size-4" aria-hidden />
              {t('directions')}
            </a>
          )}
          {f.status === 'IN_PROGRESS' && mine && !(f.partRequests ?? []).length && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                confirm({ title: t('undo'), description: t('undoConfirm'), confirmLabel: t('undo'), danger: true, run: () => act(`/faults/${id}/undo-arrive`, () => router.replace('/field/faults')) })
              }
            >
              {t('undo')}
            </Button>
          )}
        </div>
      </Card>
      {/* Ar-Ge tur 6 kalanları: mahsur arızada en önemli bilgi; yalnız atanan teknisyen işaretler. */}
      {mine && canMarkRescued(f) && <RescueButton faultId={f.id} big label={f.number} />}
      {f.trapped && f.rescuedAt && <RescuedNote at={f.rescuedAt} />}
      {f.locationStatus === 'FAR' && <Alert tone="warning">{t('far', { distance: f.distanceM ?? 0 })}</Alert>}
      <div className="flex flex-col gap-4 empty:hidden max-md:order-2">
        {!composing && <FaultQuotesCard f={f} linkQuotes={false} />}
        {!composing && (
          <FieldPartRequestsCard f={f} canAdd={f.status === 'IN_PROGRESS' && mine && can('fault.request_parts')} onAdd={() => setComposing(true)} />
        )}
      </div>
      </div>
      <div className="flex min-w-0 flex-col gap-4 max-md:contents">
      <div className="flex flex-col gap-4 empty:hidden max-md:order-1 md:max-w-[22.5rem]">
      {can('payment.collect') && mine && (f.status === 'IN_PROGRESS' || f.status === 'RESOLVED') && (
        <LinkButton href={`/field/payments/new?faultId=${f.id}`} variant="secondary" size="lg" className="w-full">
          <HandCoins className="size-5" aria-hidden />
          {t('collectPayment')}
        </LinkButton>
      )}

      {f.status === 'OPEN' && (
        <Button size="lg" disabled={offline || !!acting} title={offline ? to('needsInternet') : undefined} loading={acting === `/faults/${id}/claim`} onClick={() => void act(`/faults/${id}/claim`, () => toast.success(t('claimed')))}>
          <Hand className="size-5" aria-hidden />
          {t('claim')}
        </Button>
      )}
      {f.status === 'OPEN' && <NeedsInternet />}
      {/* 19.12.2026: "Gördüm" ve "Yola çıktım" — ofis, teknisyenin işi görüp görmediğini buradan bilir. */}
      {f.status === 'ASSIGNED' && mine && !f.departedAt && (
        <div className="grid grid-cols-2 gap-2">
          {f.seenAt ? (
            <p className="flex items-center gap-2 self-center text-sm text-muted">
              <Eye className="size-4" aria-hidden />
              {t('seenAt', { time: d.time(f.seenAt) })}
            </p>
          ) : (
            <Button variant="secondary" size="lg" className="w-full" loading={acting === `/faults/${id}/seen`} onClick={() => void act(`/faults/${id}/seen`, () => toast.success(t('seenDone')))}>
              <Eye className="size-5" aria-hidden />
              {t('seen')}
            </Button>
          )}
          <Button variant="secondary" size="lg" className="w-full" loading={acting === `/faults/${id}/depart`} onClick={() => void act(`/faults/${id}/depart`, () => toast.success(t('departed')))}>
            <Car className="size-5" aria-hidden />
            {t('depart')}
          </Button>
        </div>
      )}
      {f.status === 'ASSIGNED' && mine && f.departedAt && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <Car className="size-4" aria-hidden />
          {f.seenAt ? `${t('seenAt', { time: d.time(f.seenAt) })} · ` : ''}
          {t('departedAt', { time: d.dateTime(f.departedAt) })}
        </p>
      )}
      {f.status === 'ASSIGNED' && mine && other && (
        <Alert tone="warning">
          <p className="font-medium">{tm('onSiteElsewhere', { number: other.number })}</p>
          <p className="mt-1 text-sm">{other.awaitingParts ? tm('switchHint', { number: other.number }) : tm('mustCloseOther', { number: other.number })}</p>
          <div className="mt-3 flex flex-col gap-2">
            {other.awaitingParts && (
              <Button size="lg" className="w-full" onClick={() => void leaveSite(other.id, other.number, () => toast.success(tm('leftOther', { number: other.number })))}>
                {tm('switchHere', { number: other.number })}
              </Button>
            )}
            <LinkButton href={`/field/faults/${other.id}`} variant="secondary" size="lg" className="w-full">
              {tm('gotoOther', { number: other.number })}
            </LinkButton>
          </div>
        </Alert>
      )}
      {f.status === 'ASSIGNED' && mine && (
        <LinkButton href={`/field/scan?mode=fault&fault=${f.id}`} size="lg" className="w-full">
          <QrCode className="size-5" aria-hidden />
          {t('arrive')}
        </LinkButton>
      )}
      {f.status === 'ASSIGNED' && mine && f.leftSiteAt && <Alert tone="brand">{tp('leftHint')}</Alert>}
      </div>
      <div className="flex min-w-0 flex-col gap-4 empty:hidden max-md:order-3">
      {f.status === 'IN_PROGRESS' && mine && (composing ? <PartRequestComposer f={f} onClose={() => setComposing(false)} /> : <Form f={f} />)}
      {f.status === 'RESOLVED' && (
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          <CheckCircle2 className="size-10 text-success" aria-hidden />
          <p className="font-semibold">{t('resolved', { number: f.number })}</p>
          <p className="text-sm text-muted">{d.dateTime(f.resolvedAt)}</p>
          <PdfButton className="h-12 w-full" url={`/api/v1/faults/${f.id}/pdf`} filename={`${f.number}-servis-formu.pdf`} label={t('pdf')} />
        </Card>
      )}
      {f.status === 'ASSIGNED' && !mine && <Alert tone="warning">{t('notYours', { name: f.assignee ? `${f.assignee.firstName} ${f.assignee.lastName}` : '' })}</Alert>}
      </div>
      </div>
      </div>
    </div>
  );
}

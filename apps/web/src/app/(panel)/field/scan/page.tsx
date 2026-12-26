'use client';
import { codeFromQr } from '@artlift/shared';
import jsQR from 'jsqr';
import { Keyboard, Loader2, MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { offlineToast } from '@/lib/offline';
import { useMaintenanceSettings } from '@/components/maintenance/quick-toggles';
import { FirstLocationDialog, firstLocationFromError, type FirstLocationRequest } from '@/components/field/first-location-dialog';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { arriveFaultOffline } from '@/lib/faults';
import { isNetworkError } from '@/lib/field-actions';
import { currentPosition, startMaintenanceOffline } from '@/lib/maintenance';
import { submitField } from '@/lib/work-orders';
import { useCan, useMe } from '@/lib/session';
import { QrPermissionRequest } from '@/components/field/qr-permission-request';

type StartResult = { id: string; resumed: boolean; created?: boolean; locationStatus: string; distanceM: number | null };

/** GET /maintenance/scan/:code — QR okutulunca yapılacak iş önerisi (sunucu karar verir). */
type ScanFault = { id: string; number: string; status: string; trapped: boolean; assignedToMe: boolean };
type ScanContext = {
  elevator: { id: string; code: string; name: string; building: { id: string; name: string; hasLocation: boolean } };
  faults: ScanFault[];
  maintenance: { id: string; status: string; mine: boolean; inProgressByMe: boolean } | null;
  /** Bakımın neden başlatılamadığı; engel yoksa null. */
  maintenanceBlocked?: 'RED_LABEL' | null;
  suggestion:
    | { action: 'FAULT_ARRIVE'; faultId: string }
    | { action: 'MAINTENANCE_RESUME'; maintenanceId: string }
    | { action: 'MAINTENANCE_START'; maintenanceId: string }
    | { action: 'NONE' };
};

type Scan = { code: string; method: 'QR' | 'MANUAL'; reason: string; qrPermissionId?: string };
type Busy = null | 'checking' | 'location' | 'starting';

function Scanner() {
  const t = useTranslations('field.scan');
  const tw = useTranslations('workOrders');
  const tl = useTranslations('firstLocation');
  const to = useTranslations('offline');
  const me = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const can = useCan();
  const errorText = useErrorText();
  const video = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [reason, setReason] = useState('');
  // Bulunan QR (kamera/bağlantı). Hata sonrası kendiliğinden SIFIRLANMAZ: kullanıcı denemesinde (teknisyen-hakan)
  // LOCATION_TOO_FAR sonrası sıfırlanıp yeniden çalışan etki saniyede ~33 istekle sonsuz "başlatılıyor…" döngüsüne
  // giriyordu. Yeniden deneme yalnız kullanıcının "Tekrar dene" / "Yeniden okut" dokunuşuyla olur.
  const found = useRef(false);
  const last = useRef<Scan | null>(null);
  const [ctx, setCtx] = useState<ScanContext | null>(null);
  const [none, setNone] = useState(false);
  const [confirm, setConfirm] = useState<{ number: string; text: string; faultId: string } | null>(null);
  // Denetim 24.12.2026 (backend-saha-09): asansörde başkasına atanmış açık arıza varken yeni arıza açmadan önce sorulur.
  const [openFault, setOpenFault] = useState<{ number: string; assignee: string } | null>(null);
  // mode=fault: arızaya varış (fault= verilmişse o arıza; yoksa asansördeki arıza ya da sahada yeni arıza).
  const faultMode = params.get('mode') === 'fault';
  const faultId = params.get('fault') ?? undefined;
  // mode=workorder&wo=<id>: revizyon/montaj iş emrine varış (çevrimdışı kuyruktan, tekil kayıt kimliğiyle).
  const woId = params.get('mode') === 'workorder' ? params.get('wo') : null;
  const cfg = useMaintenanceSettings().data;
  // İlk işlemde konum kaydı: binada konum yoksa (ve "Konum zorunlu" açıksa) işlemden önce kapatılamayan pencere.
  // Kaydedilince `resume` aynı işlemi kaldığı yerden yeniden gönderir; "Vazgeç" işlemi başlatmaz.
  const [locate, setLocate] = useState<{ request: FirstLocationRequest; resume: () => void } | null>(null);

  // İşlevler her çizimde yeniden kurulur; etkiler bunlara bağımlı değildir (ref üzerinden en güncel hâli çağrılır).
  const fail = (e: unknown, resume?: () => void) => {
    setBusy(null);
    const req = resume ? firstLocationFromError(e) : null;
    if (req && resume) {
      setLocate({ request: req, resume });
      return;
    }
    setError(errorText(e));
  };
  /**
   * QR çözümlemesinden binanın konumu yok biliniyorsa pencere işlemden ÖNCE açılır (sunucuya boşuna istek gitmez).
   * Ayar henüz yüklenmediyse ön denetim yapılmaz: karar sunucudadır (BUILDING_LOCATION_REQUIRED gelirse pencere açılır).
   */
  const needsLocation = (c: ScanContext | null) => !!c && !c.elevator.building.hasLocation && cfg?.locationRequired === true;

  const arriveWorkOrder = async (s: Scan, location: Awaited<ReturnType<typeof currentPosition>>) => {
    try {
      const r = await submitField({ workOrderId: woId!, kind: 'arrive', path: `/work-orders/${woId}/arrive`, method: 'POST', data: { method: s.method, code: s.code, qrSkipReason: s.reason, location }, label: s.code });
      if (r.queued) toast.warning(tw('sync.queued'));
      else toast.success(tw('field.arrived'));
      router.replace(`/field/work-orders/${woId}`);
    } catch (e) {
      fail(e, () => void handle(s));
    }
  };

  const arriveFault = async (s: Scan, fid: string | undefined, check = true, confirmNew = false) => {
    setError(null);
    setOpenFault(null);
    if (check && needsLocation(ctx)) {
      setLocate({ request: { building: ctx!.elevator.building, ref: { type: 'fault', ...(fid ? { id: fid } : {}) } }, resume: () => void arriveFault(s, fid, false, confirmNew) });
      return;
    }
    setBusy('location');
    const location = await currentPosition();
    setBusy('starting');
    try {
      const r = await post<StartResult>('/faults/arrive', { code: s.code, method: s.method, qrSkipReason: s.reason, location, faultId: fid, ...(confirmNew ? { confirmNew: true } : {}), ...(s.qrPermissionId ? { qrPermissionId: s.qrPermissionId } : {}) });
      if (r.locationStatus === 'FAR') toast.warning(t('far', { distance: r.distanceM ?? 0 }));
      if (r.created) toast.info(t('faultCreated'));
      router.replace(`/field/faults/${r.id}`);
    } catch (e) {
      // Çekim yok: arıza telefondaysa yerelde "sahada" sayılır, varış kaydı (anıyla) internet gelince gider.
      if (isNetworkError(e) && fid) {
        const r = await arriveFaultOffline({ faultId: fid, code: s.code, method: s.method, qrSkipReason: s.reason, location });
        if (r === 'ok') {
          offlineToast(to('startedOffline'));
          router.replace(`/field/faults/${fid}`);
          return;
        }
        setBusy(null);
        setError(to(r === 'wrong' ? 'wrongElevator' : 'needsInternet'));
        return;
      }
      if (e instanceof ApiError && e.code === 'ELEVATOR_HAS_OPEN_FAULT') {
        setBusy(null);
        setOpenFault({ number: String(e.body.meta?.number ?? ''), assignee: String(e.body.meta?.assignee ?? '') });
        return;
      }
      fail(e, () => void arriveFault(s, fid, false, confirmNew));
    }
  };

  /** Çekim yok: asansör kişinin listesindeyse bakım yerelde başlar, başlatma kaydı (anıyla) internet gelince gider. */
  const startOffline = async (s: Scan, location: Awaited<ReturnType<typeof currentPosition>>, confirmOpenFault = false) => {
    const u = me.user;
    const r = await startMaintenanceOffline({ code: s.code, method: s.method, qrSkipReason: s.reason, location, confirmOpenFault }, { id: u.id, firstName: u.firstName, lastName: u.lastName }).catch(() => null);
    if (!r) return false;
    if (r === 'red') {
      setBusy(null);
      setError(t('redLabelText'));
      return true;
    }
    if (!r.resumed) offlineToast(to('startedOffline'));
    router.replace(`/field/${r.id}`);
    return true;
  };

  const startMaintenance = async (s: Scan, confirmOpenFault: boolean, c: ScanContext | null = ctx) => {
    setError(null);
    setConfirm(null);
    if (needsLocation(c)) {
      const mId = c!.maintenance?.id;
      setLocate({ request: { building: c!.elevator.building, ref: { type: 'maintenance', ...(mId ? { id: mId } : {}) } }, resume: () => void startMaintenance(s, confirmOpenFault, null) });
      return;
    }
    setBusy('location');
    // Konum alınamazsa da istek gider: konum zorunluysa sunucu reddeder, değilse "konumsuz" işaretlenir.
    const location = await currentPosition();
    setBusy('starting');
    try {
      const r = await post<StartResult>('/maintenance/start', { code: s.code, method: s.method, qrSkipReason: s.reason, location, ...(confirmOpenFault ? { confirmOpenFault: true } : {}), ...(s.qrPermissionId ? { qrPermissionId: s.qrPermissionId } : {}) });
      if (r.locationStatus === 'FAR') toast.warning(t('far', { distance: r.distanceM ?? 0 }));
      router.replace(`/field/${r.id}`);
    } catch (e) {
      if (isNetworkError(e) && (await startOffline(s, location, confirmOpenFault))) return;
      // Bu asansörde kişiye atanmış açık arıza var: önce sorulur, onaylanırsa confirmOpenFault ile yeniden gönderilir.
      if (e instanceof ApiError && e.code === 'FAULT_ASSIGNED_ON_ELEVATOR' && typeof e.body.meta?.faultId === 'string') {
        setBusy(null);
        setConfirm({ number: String(e.body.meta.number ?? ''), text: errorText(e), faultId: e.body.meta.faultId });
        return;
      }
      fail(e, () => void startMaintenance(s, confirmOpenFault, null));
    }
  };

  /** Okunan kodla yapılacak işi belirler. Her okuma için bir kez çağrılır; kendiliğinden tekrar denemez. */
  const handle = async (s: Scan) => {
    last.current = s;
    setError(null);
    setCtx(null);
    setNone(false);
    if (woId) {
      setBusy('location');
      const location = await currentPosition();
      setBusy('starting');
      return arriveWorkOrder(s, location);
    }
    if (faultMode) return arriveFault(s, faultId);
    // Bakım ekranı: önce sunucuya "bu asansörde ne yapılmalı?" diye sorulur (atanmış arıza varsa önce o önerilir).
    setBusy('checking');
    let c: ScanContext;
    try {
      c = await api<ScanContext>(`/maintenance/scan/${encodeURIComponent(s.code)}`);
    } catch (e) {
      if (isNetworkError(e)) {
        // Çekim yok: sunucuya sorulamaz; asansör telefondaki listede varsa bakım yerelde başlatılır.
        setBusy('location');
        const location = await currentPosition();
        if (await startOffline(s, location)) return;
        setBusy(null);
        setError(to('needsInternet'));
        return;
      }
      return fail(e);
    }
    setBusy(null);
    switch (c.suggestion.action) {
      case 'FAULT_ARRIVE':
        setCtx(c);
        return;
      case 'MAINTENANCE_RESUME':
        router.replace(`/field/${c.suggestion.maintenanceId}`);
        return;
      case 'MAINTENANCE_START':
        return startMaintenance(s, false, c);
      default:
        setCtx(c);
        setNone(true);
    }
  };
  const handleRef = useRef(handle);
  handleRef.current = handle;
  const run = useCallback((s: Scan) => void handleRef.current(s), []);

  /** Kullanıcının elle tekrar denemesi: bağlantı/elle kodda aynı kod, kamerada yeniden okutma. */
  const retry = () => {
    if (last.current && (fromLink || last.current.method === 'MANUAL')) run(last.current);
    else {
      setError(null);
      setCtx(null);
      setNone(false);
      found.current = false;
    }
  };

  // QR etiketi telefonun kendi kamerasıyla okutulduysa (/q/AL-00012) kod adres satırında gelir.
  const fromLink = params.get('code');
  // ?manual=1: QR zorunluluğu kapalıyken listeden "Başlat" ile gelindi (kodla başlatma).
  const linkMethod = params.get('manual') === '1' ? 'MANUAL' : 'QR';
  useEffect(() => {
    if (fromLink && !found.current) {
      found.current = true;
      run({ code: codeFromQr(fromLink), method: linkMethod, reason: '' });
    }
  }, [fromLink, linkMethod, run]);

  useEffect(() => {
    if (fromLink) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    const canvas = document.createElement('canvas');
    const ctx2d = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = () => {
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA && !found.current) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        ctx2d.drawImage(v, 0, 0);
        const img = ctx2d.getImageData(0, 0, canvas.width, canvas.height);
        const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (qr?.data) {
          found.current = true;
          navigator.vibrate?.(80);
          run({ code: codeFromQr(qr.data), method: 'QR', reason: '' });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
        raf = requestAnimationFrame(tick);
      })
      .catch(() => setCameraError(true));
    if (!navigator.mediaDevices) setCameraError(true);
    return () => {
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [fromLink, run]);

  const suggested = ctx && ctx.suggestion.action === 'FAULT_ARRIVE' ? ctx.faults.find((f) => f.id === (ctx.suggestion as { faultId: string }).faultId) : null;
  const maintenanceStartable = !!ctx?.maintenance && ctx.maintenance.status !== 'COMPLETED' && !ctx.maintenanceBlocked && can('maintenance.perform');

  // QR zorunluysa kodla başlatma yetki + gerekçe ister; ayar kapalıysa herkes kodla başlatabilir.
  const reasonNeeded = cfg?.qrRequired !== false;
  const canSkip = !reasonNeeded || can('maintenance.skip_qr');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={woId ? `/field/work-orders/${woId}` : faultMode ? '/field/faults' : '/field'}>{woId ? tw('field.backToWork') : faultMode ? t('backFaults') : t('back')}</BackLink>
        <h1 className="title-record">{woId ? tw('field.arriveTitle') : faultMode ? t('titleFault') : t('title')}</h1>
        <p className="mt-1 text-sm text-muted">{woId ? tw('field.arriveText') : faultMode ? (faultId ? t('descriptionFaultArrive') : t('descriptionFaultNew')) : t('description')}</p>
      </div>

      {!fromLink && (
        <div className="relative mx-auto aspect-square w-full max-w-md overflow-hidden rounded-2xl bg-night">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video ref={video} playsInline muted className="size-full object-cover" />
          <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-2 border-white/90" aria-hidden />
          {cameraError && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white">{t('cameraError')}</p>}
        </div>
      )}

      {busy && (
        <Alert tone="brand">
          <span className="flex items-center gap-2">
            {busy === 'location' ? <MapPin className="size-4" aria-hidden /> : <Loader2 className="size-4 animate-spin" aria-hidden />}
            {busy === 'location' ? t('locating') : busy === 'checking' ? t('checking') : faultMode ? t('startingFault') : t('starting')}
          </span>
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      {error && last.current && (
        <Button variant="secondary" size="lg" onClick={retry}>
          {fromLink || last.current.method === 'MANUAL' ? t('retry') : t('scanAgain')}
        </Button>
      )}

      {/* QR okutulunca: bu asansörde kişiye atanmış (veya havuzda mahsur) arıza varsa önce arızaya varış önerilir. */}
      {ctx && suggested && last.current && (
        <div className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4" role="status">
          <p className="font-semibold text-danger">
            {suggested.assignedToMe ? t('choiceAssigned', { number: suggested.number }) : t('choiceTrapped', { number: suggested.number })}
            {suggested.trapped && <Badge tone="danger" className="ms-2">{t('trapped')}</Badge>}
          </p>
          <p className="text-sm text-ink">
            {ctx.elevator.code} · {ctx.elevator.name} · {ctx.elevator.building.name}
          </p>
          <p className="text-sm text-muted">{t(ctx.maintenanceBlocked ? 'redLabelText' : 'choiceText')}</p>
          <Button size="lg" variant="danger" disabled={!!busy} onClick={() => void arriveFault(last.current!, suggested.id)}>
            {t('arriveFault', { number: suggested.number })}
          </Button>
          {maintenanceStartable && (
            <Button variant="secondary" size="lg" disabled={!!busy} onClick={() => void startMaintenance(last.current!, true)}>
              {t('startMaintenanceAnyway')}
            </Button>
          )}
        </div>
      )}
      {ctx && none && last.current && (
        <div className={cn('flex flex-col gap-3 rounded-xl border p-4', ctx.maintenanceBlocked ? 'border-danger/30 bg-danger-soft' : 'border-line bg-surface')} role={ctx.maintenanceBlocked ? 'alert' : 'status'} data-testid={ctx.maintenanceBlocked ? 'red-label-block' : undefined}>
          <p className={cn('font-semibold', ctx.maintenanceBlocked && 'text-danger')}>{t(ctx.maintenanceBlocked ? 'redLabelTitle' : 'noneTitle')}</p>
          <p className="text-sm text-ink">
            {ctx.elevator.code} · {ctx.elevator.name} · {ctx.elevator.building.name}
          </p>
          <p className="text-sm text-muted">{t(ctx.maintenanceBlocked ? 'redLabelText' : 'noneText')}</p>
          {ctx.faults.map((f) => (
            <Button key={f.id} variant="secondary" size="lg" disabled={!!busy} onClick={() => void arriveFault(last.current!, f.id)}>
              {t('arriveFault', { number: f.number })}
            </Button>
          ))}
          {can('fault.claim') && ctx.faults.length === 0 && (
            <Button variant="secondary" size="lg" disabled={!!busy} onClick={() => void arriveFault(last.current!, undefined)}>
              {t('openFault')}
            </Button>
          )}
        </div>
      )}

      {canSkip ? (
        <Button variant="secondary" size="lg" onClick={() => setManualOpen(true)} disabled={!!busy}>
          <Keyboard className="size-4" aria-hidden />
          {t('manual')}
        </Button>
      ) : !woId && (!faultMode || faultId) ? (
        // Ar-Ge tur 6 kalanları: QR okunmuyorsa ofisten tek seferlik izin (iş emri varışı bu akışın dışında).
        <QrPermissionRequest
          kind={faultMode ? 'FAULT' : 'MAINTENANCE'}
          faultId={faultMode ? faultId : undefined}
          disabled={!!busy}
          onUse={(r) => {
            found.current = true;
            run({ code: r.elevator?.code ?? '', method: 'MANUAL', reason: '', qrPermissionId: r.id });
          }}
        />
      ) : (
        <p className="text-center text-note text-muted">{t('manualNotAllowed')}</p>
      )}

      <Dialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        title={t('manualTitle')}
        description={reasonNeeded ? t('manualText') : t('manualTextFree')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setManualOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={!manualCode.trim() || (reasonNeeded && reason.trim().length < 3)}
              onClick={() => {
                setManualOpen(false);
                found.current = true;
                run({ code: codeFromQr(manualCode), method: 'MANUAL', reason: reason.trim() });
              }}
            >
              {t('start')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('code')}>
            {(id) => <Input id={id} value={manualCode} onChange={(e) => setManualCode(e.target.value)} placeholder="AL-00012" dir="ltr" className="font-mono uppercase" autoCapitalize="characters" />}
          </Field>
          {reasonNeeded && (
            <Field label={t('reason')} hint={t('reasonHint')}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          )}
        </div>
      </Dialog>

      <FirstLocationDialog
        request={locate?.request ?? null}
        onSaved={() => {
          const resume = locate?.resume;
          setLocate(null);
          // Bina konumu artık var: QR çözümlemesindeki bilgi de güncellenir (aynı işlem tekrar sormaz).
          setCtx((c) => (c ? { ...c, elevator: { ...c.elevator, building: { ...c.elevator.building, hasLocation: true } } } : c));
          resume?.();
        }}
        onCancel={() => {
          setLocate(null);
          setBusy(null);
          setError(tl('cancelled'));
        }}
      />

      <Dialog
        open={!!openFault}
        onOpenChange={(o) => !o && setOpenFault(null)}
        title={t('openFaultTitle')}
        description={openFault ? t('openFaultText', openFault) : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpenFault(null)}>
              {t('openFaultBack')}
            </Button>
            <Button variant="secondary" onClick={() => last.current && void arriveFault(last.current, undefined, true, true)}>
              {t('openFaultNew')}
            </Button>
          </>
        }
      />

      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('confirmTitle')}
        description={confirm?.text}
        footer={
          <>
            <Button variant="secondary" onClick={() => confirm && last.current && void startMaintenance(last.current, true)}>
              {t('startMaintenanceAnyway')}
            </Button>
            <Button variant="danger" onClick={() => confirm && last.current && void arriveFault(last.current, confirm.faultId)}>
              {t('arriveFault', { number: confirm?.number ?? '' })}
            </Button>
          </>
        }
      />
    </div>
  );
}

export default function ScanPage() {
  return (
    <Suspense>
      <Scanner />
    </Suspense>
  );
}

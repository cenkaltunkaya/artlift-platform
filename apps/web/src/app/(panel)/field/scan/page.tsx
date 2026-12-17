'use client';
import { codeFromQr } from '@artlift/shared';
import jsQR from 'jsqr';
import { Keyboard, Loader2, MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useMaintenanceSettings } from '@/components/maintenance/quick-toggles';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { currentPosition } from '@/lib/maintenance';
import { submitField } from '@/lib/work-orders';
import { useCan } from '@/lib/session';

type StartResult = { id: string; resumed: boolean; created?: boolean; locationStatus: string; distanceM: number | null };

function Scanner() {
  const t = useTranslations('field.scan');
  const tw = useTranslations('workOrders');
  const router = useRouter();
  const params = useSearchParams();
  const can = useCan();
  const errorText = useErrorText();
  const video = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState(false);
  const [busy, setBusy] = useState<null | 'location' | 'starting'>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [reason, setReason] = useState('');
  const found = useRef(false);
  // mode=fault: arızaya varış (fault= verilmişse o arıza; yoksa asansördeki arıza ya da sahada yeni arıza).
  const faultMode = params.get('mode') === 'fault';
  const faultId = params.get('fault') ?? undefined;
  // mode=workorder&wo=<id>: revizyon/montaj iş emrine varış (çevrimdışı kuyruktan, tekil kayıt kimliğiyle).
  const woId = params.get('mode') === 'workorder' ? params.get('wo') : null;
  const cfg = useMaintenanceSettings().data;

  const start = useCallback(
    async (code: string, method: 'QR' | 'MANUAL', qrSkipReason = '') => {
      setError(null);
      setBusy('location');
      // Konum alınamazsa da istek gider: konum zorunluysa sunucu reddeder, değilse "konumsuz" işaretlenir.
      const location = await currentPosition();
      setBusy('starting');
      if (woId) {
        try {
          const r = await submitField({ workOrderId: woId, kind: 'arrive', path: `/work-orders/${woId}/arrive`, method: 'POST', data: { method, code, qrSkipReason, location }, label: code });
          if (r.queued) toast.warning(tw('sync.queued'));
          else toast.success(tw('field.arrived'));
          router.replace(`/field/work-orders/${woId}`);
        } catch (e) {
          setBusy(null);
          found.current = false;
          setError(errorText(e));
        }
        return;
      }
      try {
        const r = faultMode
          ? await post<StartResult>('/faults/arrive', { code, method, qrSkipReason, location, faultId })
          : await post<StartResult>('/maintenance/start', { code, method, qrSkipReason, location });
        if (r.locationStatus === 'FAR') toast.warning(t('far', { distance: r.distanceM ?? 0 }));
        if (r.locationStatus === 'REFERENCE_SET' && !r.resumed) toast.info(t('referenceSet'));
        if (r.created) toast.info(t('faultCreated'));
        router.replace(faultMode ? `/field/faults/${r.id}` : `/field/${r.id}`);
      } catch (e) {
        setBusy(null);
        found.current = false;
        setError(errorText(e));
      }
    },
    [router, t, tw, errorText, faultMode, faultId, woId],
  );

  // QR etiketi telefonun kendi kamerasıyla okutulduysa (/q/AL-00012) kod adres satırında gelir.
  const fromLink = params.get('code');
  // ?manual=1: QR zorunluluğu kapalıyken listeden "Başlat" ile gelindi (kodla başlatma).
  const linkMethod = params.get('manual') === '1' ? 'MANUAL' : 'QR';
  useEffect(() => {
    if (fromLink && !found.current) {
      found.current = true;
      void start(codeFromQr(fromLink), linkMethod);
    }
  }, [fromLink, linkMethod, start]);

  useEffect(() => {
    if (fromLink) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = () => {
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA && !found.current) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        ctx.drawImage(v, 0, 0);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (qr?.data) {
          found.current = true;
          navigator.vibrate?.(80);
          void start(codeFromQr(qr.data), 'QR');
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
  }, [fromLink, start]);

  // QR zorunluysa kodla başlatma yetki + gerekçe ister; ayar kapalıysa herkes kodla başlatabilir.
  const reasonNeeded = cfg?.qrRequired !== false;
  const canSkip = !reasonNeeded || can('maintenance.skip_qr');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={woId ? `/field/work-orders/${woId}` : faultMode ? '/field/faults' : '/field'}>{woId ? tw('field.backToWork') : faultMode ? t('backFaults') : t('back')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight">{woId ? tw('field.arriveTitle') : faultMode ? t('titleFault') : t('title')}</h1>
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
            {busy === 'location' ? t('locating') : faultMode ? t('startingFault') : t('starting')}
          </span>
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      {error && fromLink && (
        <Button variant="secondary" onClick={() => void start(codeFromQr(fromLink), linkMethod)}>
          {t('retry')}
        </Button>
      )}

      {canSkip ? (
        <Button variant="secondary" className="h-12" onClick={() => setManualOpen(true)} disabled={!!busy}>
          <Keyboard className="size-4" aria-hidden />
          {t('manual')}
        </Button>
      ) : (
        <p className="text-center text-[13px] text-muted">{t('manualNotAllowed')}</p>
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
                void start(codeFromQr(manualCode), 'MANUAL', reason.trim());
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

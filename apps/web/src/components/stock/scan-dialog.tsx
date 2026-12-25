'use client';
import { materialCodeFromScan } from '@artlift/shared';
import { Loader2, ScanLine } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { ApiError, api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { Material } from '@/lib/stock';

/** Tarayıcının yerleşik barkod okuyucusu (Android Chrome'da var; iPhone Safari'de yok, orada yalnız QR okunur). */
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o?: { formats?: string[] }) => Detector;
const BARCODE_FORMATS = ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e'];

async function makeDetector(): Promise<Detector | null> {
  const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = (await Ctor.getSupportedFormats?.()) ?? BARCODE_FORMATS;
    const formats = BARCODE_FORMATS.filter((f) => supported.includes(f));
    return formats.length ? new Ctor({ formats }) : null;
  } catch {
    return null;
  }
}

/** Okunan yazıyı (QR adresi, üretici barkodu ya da elle yazılan kod) malzemeye çevirir. */
export function lookupMaterial(text: string) {
  return api<Material>(`/materials/by-code/${encodeURIComponent(materialCodeFromScan(text))}`);
}

/**
 * Malzeme okutma penceresi: arka kamera açılır, raf etiketindeki QR (her telefonda) ya da destekleyen telefonda
 * kutu üstündeki barkod okunur. Kamera yoksa veya izin verilmezse kod elle yazılır. Bulunan malzeme `onFound` ile döner
 * ve pencere kapanır; bulunamazsa uyarı çıkar, kamera okumaya devam eder.
 */
export function ScanDialog({ open, onOpenChange, onFound }: { open: boolean; onOpenChange: (o: boolean) => void; onFound: (m: Material) => void }) {
  const t = useTranslations('stock.scan');
  const errorText = useErrorText();
  const video = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const lastMiss = useRef('');
  const [cameraError, setCameraError] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  const resolve = async (text: string) => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      const m = await lookupMaterial(text);
      navigator.vibrate?.(80);
      setError(null);
      setManual('');
      onFound(m);
      onOpenChange(false);
    } catch (e) {
      lastMiss.current = text;
      setError(e instanceof ApiError && e.status === 404 ? t('notFound', { code: materialCodeFromScan(text) }) : errorText(e));
    } finally {
      busy.current = false;
      setChecking(false);
    }
  };
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCameraError(false);
    lastMiss.current = '';
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    let detector: Detector | null = null;
    let detecting = false;
    // QR okuma kitaplığı (46 KB) sayfayla değil, pencere açılınca iner (hiz-erisilebilirlik-06). İnmezse yerleşik okuyucu
    // ya da elle kod yazma çalışmaya devam eder.
    let readQr: typeof import('jsqr').default | null = null;
    void import('jsqr').then((m) => (readQr = m.default)).catch(() => undefined);
    const canvas = document.createElement('canvas');
    const ctx2d = canvas.getContext('2d', { willReadFrequently: true })!;
    // Aynı bulunamayan kod kamerada durdukça tekrar tekrar sorulmaz.
    const found = (text: string) => {
      if (text && text !== lastMiss.current && !busy.current) void resolveRef.current(text);
    };
    const tick = () => {
      if (stopped) return;
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA && !busy.current) {
        if (detector && !detecting) {
          detecting = true;
          detector
            .detect(v)
            .then((codes) => codes[0] && found(codes[0].rawValue))
            .catch(() => undefined)
            .finally(() => (detecting = false));
        } else if (!detector && readQr) {
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          ctx2d.drawImage(v, 0, 0);
          const img = ctx2d.getImageData(0, 0, canvas.width, canvas.height);
          const qr = readQr(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (qr?.data) found(qr.data);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    void makeDetector().then((d) => (detector = d));
    if (!navigator.mediaDevices) setCameraError(true);
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((tr) => tr.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
        raf = requestAnimationFrame(tick);
      })
      .catch(() => setCameraError(true));
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} icon={<ScanLine />} title={t('title')} description={t('description')}>
      <div className="flex flex-col gap-3">
        <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-2xl bg-night">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video ref={video} playsInline muted className="size-full object-cover" />
          <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-2 border-white/90" aria-hidden />
          {cameraError && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white">{t('cameraError')}</p>}
          {checking && (
            <span className="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-xs text-white">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              {t('checking')}
            </span>
          )}
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) void resolve(manual);
          }}
        >
          <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder={t('manual')} aria-label={t('manual')} autoComplete="off" className="h-11 sm:h-10" />
          <Button type="submit" variant="secondary" size="touch" disabled={!manual.trim() || checking}>
            {t('find')}
          </Button>
        </form>
      </div>
    </Dialog>
  );
}

/** Okut düğmesi (simgeli). Liste, sayım ve hareket formunda arama kutusunun yanında durur. */
export function ScanButton({ onFound, label, className }: { onFound: (m: Material) => void; label?: string; className?: string }) {
  const t = useTranslations('stock.scan');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" size="touch" className={cn('shrink-0', className)} onClick={() => setOpen(true)}>
        <ScanLine className="size-4" aria-hidden />
        {label ?? t('button')}
      </Button>
      <ScanDialog open={open} onOpenChange={setOpen} onFound={onFound} />
    </>
  );
}

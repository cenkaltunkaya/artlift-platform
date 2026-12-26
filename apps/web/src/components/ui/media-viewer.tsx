'use client';
import { ChevronLeft, ChevronRight, Download, FileText, LoaderCircle, Share2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode, type TouchEvent } from 'react';
import { toast } from 'sonner';
import { fetchFile } from '@/lib/api';
import { fileNameFromDisposition } from '@/lib/content-disposition';
import { useErrorText } from '@/lib/errors';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { PdfPages } from '@/components/pdf-pages';

/**
 * Fotoğraf / dosya görüntüleyici (Cenk 23.12, iPhone: "sarı görsele tıklayınca bembeyaz sayfada açılıyor; ne geri
 * var ne kapat"). Ana ekran uygulamasında (PWA) `target="_blank"` bağlantı aynı pencerede, düğmesiz açılıyordu.
 * Artık görsel ve ekler sayfanın üstünde tam ekran açılır:
 * - Üstte her zaman "✕ Kapat"; yanında Paylaş (telefon destekliyorsa) ve İndir.
 * - Birden çok görselde ‹ › düğmeleri, yana kaydırma ve klavye okları; "2 / 5" sayacı.
 * - Aşağı çekme, Esc, telefonun / tarayıcının geri hareketi ve ilk görselde sağa çekme görüntüleyiciyi kapatır;
 *   alttaki sayfa yerinde kalır (geçmişe tek bir adım eklenir, kapatınca geri alınır).
 * - Büyütme: iki parmakla, çift dokunuşla veya büyüteç düğmesiyle; büyükken tek parmakla gezdirilir.
 * - Türü bilinmeyen ek (`kind: 'file'`): indirilir; görselse görsel, PDF'se sayfalar ekran genişliğinde gösterilir,
 *   diğer dosyalarda yalnız İndir / Paylaş kalır.
 * Dosyayı veren uç nokta yetkiyi ayrıca denetler.
 */

export type MediaItem = {
  url: string;
  /** Başlık / erişilebilir ad (ör. "Fotoğraf 2"). */
  label: string;
  /** image: doğrudan <img>; file: türü sunucudan öğrenilir (görsel, PDF ya da başka dosya). */
  kind?: 'image' | 'file';
};

type Props = {
  items: MediaItem[];
  index?: number;
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
  title?: string;
};

/**
 * Küçük resmi / ek bağlantısını saran bağlantı. Dokununca görüntüleyici açılır; bilgisayarda Ctrl/⌘ ile tıklama
 * ve orta tuş eskisi gibi yeni sekmede açar.
 */
export function MediaLink({ items, index = 0, className, children, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const item = items[index];
  if (!item) return null;
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    setOpen(true);
  };
  return (
    <>
      <a href={item.url} onClick={onClick} className={className} data-media-link {...rest}>
        {children}
      </a>
      {open && <MediaViewer items={items} start={index} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Açık görüntüleyici sayısı (React'in çift çalıştırmasında geçmişe iki adım eklenmesin). */
let openViewers = 0;
const FLAG = 'artliftMediaViewer';

/** Telefonun geri hareketi / tarayıcının geri düğmesi görüntüleyiciyi kapatsın, sayfadan çıkmasın. */
function useBackCloses(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    openViewers++;
    const st = (window.history.state ?? {}) as Record<string, unknown>;
    // Adres değişmez: Next'in kendi kaydı korunur, uygulama içi geçmiş (nav-stack) etkilenmez.
    if (!st[FLAG]) window.history.pushState({ ...st, [FLAG]: true }, '');
    const onPop = () => ref.current();
    window.addEventListener('popstate', onPop);
    return () => {
      openViewers--;
      window.removeEventListener('popstate', onPop);
      window.setTimeout(() => {
        const now = (window.history.state ?? {}) as Record<string, unknown>;
        if (openViewers === 0 && now[FLAG]) window.history.back();
      }, 0);
    };
  }, []);
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

type Loaded = { file: File; kind: 'image' | 'pdf' | 'other'; src?: string };

async function loadItem(item: MediaItem): Promise<Loaded> {
  const res = await fetchFile(item.url);
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
  const blob = await res.blob();
  const ext = type === 'application/pdf' ? '.pdf' : type.startsWith('image/') ? `.${type.slice(6).replace('jpeg', 'jpg').replace(/\+.*/, '')}` : '';
  const fallback = `${item.label.replace(/[^\p{L}\p{N}.-]+/gu, '_').replace(/^_|_$/g, '') || 'dosya'}${ext}`;
  const name = fileNameFromDisposition(res.headers.get('content-disposition'), fallback);
  const file = new File([blob], name, { type: type || blob.type });
  const kind = type.startsWith('image/') ? 'image' : type === 'application/pdf' ? 'pdf' : 'other';
  return { file, kind, src: kind === 'image' ? URL.createObjectURL(file) : undefined };
}

function saveFile(file: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const MAX_ZOOM = 4;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function MediaViewer({ items, start = 0, onClose }: { items: MediaItem[]; start?: number; onClose: () => void }) {
  const t = useTranslations('common.viewer');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [i, setI] = useState(clamp(start, 0, items.length - 1));
  const item = items[i]!;
  const many = items.length > 1;
  useBackCloses(onClose);

  // Dosyalar bir kez indirilir (İndir / Paylaş ve türü bilinmeyen ekin gösterimi için).
  const cache = useRef(new Map<string, Promise<Loaded>>());
  const load = useCallback((it: MediaItem) => {
    let p = cache.current.get(it.url);
    if (!p) {
      p = loadItem(it);
      p.catch(() => cache.current.delete(it.url));
      cache.current.set(it.url, p);
    }
    return p;
  }, []);
  useEffect(() => {
    const c = cache.current;
    return () => {
      c.forEach((p) => p.then((l) => l.src && URL.revokeObjectURL(l.src), () => undefined));
    };
  }, []);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setLoaded(null);
    setFailed(false);
    if (item.kind !== 'file') return;
    let alive = true;
    load(item).then(
      (l) => alive && setLoaded(l),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [item, load]);

  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    try {
      const probe = new File([new Uint8Array([0xff, 0xd8])], 'a.jpg', { type: 'image/jpeg' });
      setCanShare(typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [probe] }));
    } catch {
      setCanShare(false);
    }
  }, []);
  const [busy, setBusy] = useState<'share' | 'download' | null>(null);
  const run = async (what: 'share' | 'download') => {
    setBusy(what);
    try {
      const l = await load(item);
      if (what === 'download') saveFile(l.file);
      else await navigator.share({ files: [l.file], title: l.file.name });
    } catch (e) {
      if (isAbort(e)) return;
      if (e instanceof DOMException && e.name === 'NotAllowedError') toast(t('shareAgain'));
      else toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  // Büyütme ve gezdirme.
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 });
  const zoomed = zoom.s > 1.01;
  useEffect(() => setZoom({ s: 1, x: 0, y: 0 }), [i]);
  const go = useCallback(
    (d: number) => {
      if (!many) return;
      setI((v) => (v + d + items.length) % items.length);
    },
    [many, items.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(document.dir === 'rtl' ? -1 : 1);
      else if (e.key === 'ArrowLeft') go(document.dir === 'rtl' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const touch = useRef<{ x: number; y: number; t: number; dist?: number; s0: number; x0: number; y0: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const dist = (e: TouchEvent) => {
    const [a, b] = [e.touches[0]!, e.touches[1]!];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  const onTouchStart = (e: TouchEvent) => {
    const p = e.touches[0];
    if (!p) return;
    touch.current = { x: p.clientX, y: p.clientY, t: Date.now(), dist: e.touches.length > 1 ? dist(e) : undefined, s0: zoom.s, x0: zoom.x, y0: zoom.y, moved: false };
  };
  const onTouchMove = (e: TouchEvent) => {
    const s = touch.current;
    const p = e.touches[0];
    if (!s || !p) return;
    if (e.touches.length > 1) {
      const d = dist(e);
      if (!s.dist) {
        s.dist = d;
        s.s0 = zoom.s;
        return;
      }
      s.moved = true;
      const next = clamp(s.s0 * (d / s.dist), 1, MAX_ZOOM);
      setZoom((z) => (next <= 1 ? { s: 1, x: 0, y: 0 } : { ...z, s: next }));
      return;
    }
    const dx = p.clientX - s.x;
    const dy = p.clientY - s.y;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) s.moved = true;
    if (zoomed) setZoom((z) => ({ ...z, x: s.x0 + dx, y: s.y0 + dy }));
    else if (!s.dist) setDrag(Math.abs(dx) > Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: Math.max(0, dy) });
  };
  const onTouchEnd = (e: TouchEvent) => {
    const s = touch.current;
    if (!s || e.touches.length > 0) return;
    touch.current = null;
    const p = e.changedTouches[0];
    setDrag({ x: 0, y: 0 });
    if (!p) return;
    const dx = p.clientX - s.x;
    const dy = p.clientY - s.y;
    if (!s.moved) {
      // Çift dokunuş: büyüt / küçült.
      const now = Date.now();
      if (now - lastTap.current < 300) {
        setZoom((z) => (z.s > 1.01 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }));
        lastTap.current = 0;
      } else lastTap.current = now;
      return;
    }
    if (zoomed || s.dist) return;
    const w = window.innerWidth;
    const fast = Date.now() - s.t < 300;
    const rtl = document.dir === 'rtl';
    if (Math.abs(dx) > Math.abs(dy) && (Math.abs(dx) > w * 0.2 || (fast && Math.abs(dx) > 40))) {
      const forward = rtl ? dx > 0 : dx < 0;
      if (forward && many) go(1);
      else if (!forward && (!many || i === 0)) onClose();
      else if (!forward) go(-1);
    } else if (dy > 120 || (fast && dy > 60)) onClose();
  };

  const bar = 'inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-base font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50';
  const showImage = item.kind !== 'file' ? item.url : loaded?.kind === 'image' ? loaded.src : undefined;
  const swipeStyle = !zoomed && (drag.x || drag.y) ? { transform: `translate(${drag.x}px, ${drag.y}px)`, opacity: 1 - Math.min(0.5, drag.y / 400) } : undefined;

  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[70] bg-black" />
        <D.Content
          onInteractOutside={keepOpenOnToast}
          data-media-viewer
          data-testid="media-viewer"
          className="fixed inset-0 z-[70] flex flex-col bg-black text-white outline-none"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="flex shrink-0 items-center gap-1 bg-black/60 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
            <D.Close className={bar} data-testid="media-viewer-close">
              <X className="size-5" aria-hidden />
              {tc('close')}
            </D.Close>
            <D.Title className="min-w-0 flex-1 truncate px-1 text-center text-base font-semibold">
              {item.label}
              {many && <span className="ms-2 font-normal text-white/70 tabular-nums">{t('counter', { n: i + 1, total: items.length })}</span>}
            </D.Title>
            <D.Description className="sr-only">{t('hint')}</D.Description>
            {showImage && (
              <button type="button" className={bar.replace('inline-flex', 'hidden sm:inline-flex')} onClick={() => setZoom((z) => (z.s > 1.01 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }))} aria-label={zoomed ? t('zoomOut') : t('zoomIn')} title={zoomed ? t('zoomOut') : t('zoomIn')}>
                {zoomed ? <ZoomOut className="size-5" aria-hidden /> : <ZoomIn className="size-5" aria-hidden />}
              </button>
            )}
            {canShare && (
              <button type="button" className={bar} onClick={() => void run('share')} disabled={busy !== null} aria-label={t('share')} title={t('share')}>
                {busy === 'share' ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Share2 className="size-5" aria-hidden />}
              </button>
            )}
            <button type="button" className={bar} onClick={() => void run('download')} disabled={busy !== null} aria-label={t('download')} title={t('download')}>
              {busy === 'download' ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Download className="size-5" aria-hidden />}
            </button>
          </div>

          <div
            className="relative min-h-0 flex-1 touch-none overflow-hidden select-none"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={() => {
              touch.current = null;
              setDrag({ x: 0, y: 0 });
            }}
            onClick={(e) => {
              // Bilgisayarda görselin dışına (koyu alana) tıklamak kapatır.
              if (e.target === e.currentTarget && !('ontouchstart' in window)) onClose();
            }}
          >
            {showImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={showImage}
                src={showImage}
                alt={item.label}
                draggable={false}
                onDoubleClick={() => setZoom((z) => (z.s > 1.01 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }))}
                className="absolute inset-0 size-full object-contain transition-transform duration-75"
                style={zoomed ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` } : swipeStyle}
              />
            ) : item.kind === 'file' && loaded?.kind === 'pdf' ? (
              <div className="absolute inset-0 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain bg-canvas p-2 sm:p-4" onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
                <PdfPages file={loaded.file} label={item.label} onFail={() => setLoaded({ ...loaded, kind: 'other' })} />
              </div>
            ) : failed ? (
              <p className="flex h-full items-center justify-center px-6 text-center text-sm text-white/80" role="alert">
                {t('failed')}
              </p>
            ) : loaded ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <FileText className="size-12 text-white/70" aria-hidden />
                <p className="text-sm break-all text-white/80">{loaded.file.name}</p>
                <button type="button" className={`${bar} bg-white/15`} onClick={() => void run(canShare ? 'share' : 'download')}>
                  {canShare ? <Share2 className="size-5" aria-hidden /> : <Download className="size-5" aria-hidden />}
                  {canShare ? t('share') : t('download')}
                </button>
              </div>
            ) : (
              <p className="flex h-full items-center justify-center gap-2 text-sm text-white/80" role="status">
                <LoaderCircle className="size-5 animate-spin" aria-hidden />
                {tc('loading')}
              </p>
            )}

            {many && (
              <>
                <button type="button" onClick={() => go(-1)} className="absolute inset-y-0 start-0 my-auto hidden size-12 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:ms-3 sm:flex" aria-label={t('prev')}>
                  <ChevronLeft className="size-6" aria-hidden />
                </button>
                <button type="button" onClick={() => go(1)} className="absolute inset-y-0 end-0 my-auto hidden size-12 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 sm:me-3 sm:flex" aria-label={t('next')}>
                  <ChevronRight className="size-6" aria-hidden />
                </button>
              </>
            )}
          </div>

          {many && (
            <div className="flex shrink-0 items-center justify-center gap-1.5 bg-black/60 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" aria-hidden>
              {items.map((it, k) => (
                <button key={it.url} type="button" tabIndex={-1} onClick={() => setI(k)} className={`size-2 rounded-full ${k === i ? 'bg-white' : 'bg-white/35'}`} />
              ))}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

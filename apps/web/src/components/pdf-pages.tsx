'use client';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

/**
 * PDF sayfalarını ekran genişliğinde çizer (Cenk 22.12, iPhone: "bakım formu sağdan kesik, ekrana sığmıyor").
 * iOS Safari ve ana ekran uygulaması (PWA) `iframe` içindeki PDF'i doğal boyutunda gösterip kesiyordu; burada
 * her sayfa pdf.js ile kapsayıcının genişliğine ölçeklenip `canvas`'a çizilir: açılışta sayfa tam sığar.
 * Büyütme (Cenk 26.12: "elimle büyütmek istediğimde büyütebileyim"): iki parmakla ya da çift dokunuşla en çok 5 kat;
 * bilgisayarda Ctrl + tekerlek. Uygulamanın geri kalanında büyütme kapalı kaldığından hareket burada elle işlenir:
 * parmakların altındaki nokta yerinde kalır, büyükken tek parmakla her yöne gezilir, parmak kalkınca ekrandaki sayfa
 * yeni boyutta net çizilir. Kaydırma kutusu da bu bileşendedir.
 * Genişlik değişince (telefon yan çevrilince) yeniden çizilir. pdf.js açılamazsa `onFail` ile çağıran eski
 * görünüme (iframe) döner. Kütüphane yalnız önizleme açılınca yüklenir (ilk sayfa yükünü büyütmez).
 */

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;

/** pdf.js bir kez yüklenir; ayrıştırma ayrı iş parçacığında (worker) yapılır, sayfa takılmaz. */
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs').then((lib) => {
    if (!lib.GlobalWorkerOptions.workerPort && typeof Worker !== 'undefined') {
      lib.GlobalWorkerOptions.workerPort = new Worker(new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
    }
    return lib;
  });
  pdfjsPromise.catch(() => (pdfjsPromise = null));
  return pdfjsPromise;
}

/** Çok büyük tuval iOS'ta boş kalır: çizim çözünürlüğü ekran yoğunluğuyla (en çok 3x) ve alan sınırıyla tutulur. */
const MAX_PIXELS = 12_000_000;
const MAX_ZOOM = 5;
const TAP_ZOOM = 2.5;
/** Bilgisayar ve tablette sayfa en çok bu genişlikte açılır (px). */
const MAX_WIDTH = 768;

/** Ekrandaki bir noktanın hangi sayfanın neresine denk geldiği (sayfa içi oran). */
type Anchor = { page: number; fx: number; fy: number };

export function PdfPages({ file, label, onFail, className }: { file: File; label: string; onFail: (e: unknown) => void; className?: string }) {
  const t = useTranslations('common.pdf');
  const scroller = useRef<HTMLDivElement>(null);
  /** Sayfanın büyütülmemiş genişliği (kutuya sığan). */
  const [fit, setFit] = useState(0);
  /** Nesne olduğu için boyut aynı kalsa da (iki parmakla gezdirme) her harekette yeniden yerleştirilir. */
  const [view, setView] = useState({ zoom: 1 });
  const { zoom } = view;
  const zoomRef = useRef(1);
  /** Hareket bitince artar: ekrandaki sayfalar yeni boyutta çizilir. */
  const [settled, setSettled] = useState(0);
  const [pages, setPages] = useState<{ w: number; h: number }[] | null>(null);
  const doc = useRef<import('pdfjs-dist/legacy/build/pdf.mjs').PDFDocumentProxy | null>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  /** Her tuvalin en son hangi genişlikte çizildiği. */
  const drawn = useRef<number[]>([]);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  // Kutunun genişliği: yalnız genişlik değişince (adres çubuğu yüksekliği değil) yeniden çizilir.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const cs = getComputedStyle(el);
      const next = Math.min(MAX_WIDTH, Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
      setFit((w) => (Math.abs(next - w) > 1 ? next : w));
    };
    measure();
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 120);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  // Belge bir kez açılır; sayfa ölçüleri (pt) saklanır.
  useEffect(() => {
    let alive = true;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      const lib = await loadPdfJs();
      const data = new Uint8Array(await file.arrayBuffer());
      const loading = lib.getDocument({ data });
      task = loading;
      const pdf = await loading.promise;
      if (!alive) return;
      doc.current = pdf;
      const sizes: { w: number; h: number }[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
        sizes.push({ w: vp.width, h: vp.height });
      }
      if (!alive) return;
      drawn.current = [];
      setPages(sizes);
    })().catch((e: unknown) => {
      if (alive) failRef.current(e);
    });
    return () => {
      alive = false;
      doc.current = null;
      void task?.destroy();
    };
  }, [file]);

  // Sayfalar kutunun genişliğinde çizilir. Büyütülmüşken yalnız ekranda görünen sayfalar büyük boyutta çizilir,
  // ötekiler ilk boyuta döner: telefonun belleği uzun belgede dolmasın. Yeni bir hareket önceki çizimi iptal eder.
  useEffect(() => {
    const pdf = doc.current;
    const el = scroller.current;
    if (!pdf || !el || !pages || fit < 50) return;
    let alive = true;
    let current: { cancel: () => void } | null = null;
    (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const box = el.getBoundingClientRect();
      const jobs = pages.map((p, i) => {
        const r = canvases.current[i]?.getBoundingClientRect();
        const visible = !!r && r.bottom > box.top && r.top < box.bottom;
        return { p, i, visible, target: visible ? fit * zoomRef.current : fit };
      });
      jobs.sort((a, b) => Number(b.visible) - Number(a.visible) || a.i - b.i);
      for (const { p, i, target } of jobs) {
        if (!alive) return;
        const canvas = canvases.current[i];
        if (!canvas || Math.abs((drawn.current[i] ?? 0) - target) < 1) continue;
        const page = await pdf.getPage(i + 1);
        const css = target / p.w;
        const ratio = Math.min(dpr, Math.sqrt(MAX_PIXELS / (target * p.h * css)));
        const vp = page.getViewport({ scale: css * ratio });
        // Önce ayrı bir tuvale çizilir: hazır olana kadar eski görüntü durur, sayfa beyaz yanıp sönmez.
        const next = document.createElement('canvas');
        next.width = Math.floor(vp.width);
        next.height = Math.floor(vp.height);
        try {
          const task = page.render({ canvas: next, viewport: vp, background: '#ffffff' });
          current = task;
          await task.promise;
          if (!alive) return;
          canvas.width = next.width;
          canvas.height = next.height;
          canvas.getContext('2d')?.drawImage(next, 0, 0);
          drawn.current[i] = target;
        } finally {
          // iOS tuval belleğini hemen bırakmıyor; boyutu sıfırlamak bıraktırır.
          next.width = 0;
          next.height = 0;
        }
      }
    })().catch((e: unknown) => {
      if (alive && !(e instanceof Error && e.name === 'RenderingCancelledException')) failRef.current(e);
    });
    return () => {
      alive = false;
      current?.cancel();
    };
  }, [pages, fit, settled]);

  // Büyütme: ekrandaki (x, y) noktasında duran yazı, boyut değişince aynı (ya da parmakların yeni) yerinde kalır.
  const anchorAt = useCallback((x: number, y: number): Anchor | null => {
    let best: { a: Anchor; gap: number } | null = null;
    canvases.current.forEach((c, page) => {
      if (!c) return;
      const r = c.getBoundingClientRect();
      const gap = Math.max(r.top - y, y - r.bottom, 0);
      if (!best || gap < best.gap) best = { gap, a: { page, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height } };
    });
    return (best as { a: Anchor } | null)?.a ?? null;
  }, []);
  const pending = useRef<{ a: Anchor; x: number; y: number } | null>(null);
  const zoomTo = useCallback((next: number, a: Anchor | null, x: number, y: number) => {
    const z = Math.min(MAX_ZOOM, Math.max(1, next));
    pending.current = a && { a, x, y };
    zoomRef.current = z;
    setView({ zoom: z });
  }, []);
  useLayoutEffect(() => {
    const p = pending.current;
    const el = scroller.current;
    const c = p && canvases.current[p.a.page];
    pending.current = null;
    if (!p || !el || !c) return;
    const r = c.getBoundingClientRect();
    el.scrollLeft += r.left + p.a.fx * r.width - p.x;
    el.scrollTop += r.top + p.a.fy * r.height - p.y;
  }, [view]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let pinch: { d: number; z: number; a: Anchor | null } | null = null;
    let tap: { x: number; y: number; t: number; moved: boolean } | null = null;
    let last: { x: number; y: number; t: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => setSettled((n) => n + 1), ms);
    };
    const two = (e: TouchEvent) => {
      const [a, b] = [e.touches[0]!, e.touches[1]!];
      return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        const m = two(e);
        clearTimeout(timer);
        pinch = { d: m.d, z: zoomRef.current, a: anchorAt(m.x, m.y) };
        tap = last = null;
      } else if (e.touches.length === 1) {
        const p = e.touches[0]!;
        tap = { x: p.clientX, y: p.clientY, t: Date.now(), moved: false };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        const m = two(e);
        zoomTo(pinch.z * (m.d / pinch.d), pinch.a, m.x, m.y);
      } else if (tap && e.touches[0] && Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > 10) tap.moved = true;
    };
    const onEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length < 2) {
          pinch = null;
          settle(80);
        }
        return;
      }
      const s = tap;
      tap = null;
      if (!s || s.moved || Date.now() - s.t > 300) {
        last = null;
        return;
      }
      if (last && Date.now() - last.t < 350 && Math.hypot(s.x - last.x, s.y - last.y) < 40) {
        if (e.cancelable) e.preventDefault();
        last = null;
        toggle(s.x, s.y);
      } else last = { x: s.x, y: s.y, t: Date.now() };
    };
    const onCancel = () => {
      if (pinch) settle(80);
      pinch = tap = last = null;
    };
    const toggle = (x: number, y: number) => {
      zoomTo(zoomRef.current > 1.01 ? 1 : TAP_ZOOM, anchorAt(x, y), x, y);
      settle(0);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomTo(zoomRef.current * Math.exp(-e.deltaY / 200), anchorAt(e.clientX, e.clientY), e.clientX, e.clientY);
      settle(150);
    };
    // Büyütülmüşken gezilince yeni görünen sayfalar da net çizilir.
    const onScroll = () => {
      if (!pinch && zoomRef.current > 1.01) settle(200);
    };
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: false });
    el.addEventListener('touchcancel', onCancel);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onCancel);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
    };
  }, [anchorAt, zoomTo]);

  return (
    <div
      ref={scroller}
      data-pdf-print
      className={cn('absolute inset-0 touch-pan-x touch-pan-y overflow-y-auto overscroll-contain p-2 sm:p-4', zoom > 1.001 ? 'overflow-x-auto' : 'overflow-x-hidden', className)}
    >
      <div data-testid="pdf-pages" className="mx-auto flex flex-col gap-3" style={fit > 0 ? { width: fit * zoom } : undefined}>
        {pages && fit > 0 ? (
          pages.map((p, i) => (
            <canvas
              key={i}
              ref={(el) => {
                canvases.current[i] = el;
              }}
              role="img"
              aria-label={`${label} · ${t('page', { page: i + 1, total: pages.length })}`}
              data-testid="pdf-page"
              className="block w-full bg-white shadow-sm ring-1 ring-line"
              style={{ aspectRatio: `${p.w} / ${p.h}` }}
            />
          ))
        ) : (
          <p className="flex h-40 items-center justify-center gap-2 text-sm text-muted" role="status">
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
            {t('preparing')}
          </p>
        )}
      </div>
    </div>
  );
}

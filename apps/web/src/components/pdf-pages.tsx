'use client';
import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

/**
 * PDF sayfalarını ekran genişliğinde çizer (Cenk 22.12, iPhone: "bakım formu sağdan kesik, ekrana sığmıyor").
 * iOS Safari ve ana ekran uygulaması (PWA) `iframe` içindeki PDF'i doğal boyutunda gösterip kesiyordu; burada
 * her sayfa pdf.js ile kapsayıcının genişliğine ölçeklenip `canvas`'a çizilir: yana kaydırma ve büyütme gerekmez.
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

export function PdfPages({ file, label, onFail }: { file: File; label: string; onFail: (e: unknown) => void }) {
  const t = useTranslations('common.pdf');
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pages, setPages] = useState<{ w: number; h: number }[] | null>(null);
  const doc = useRef<import('pdfjs-dist/legacy/build/pdf.mjs').PDFDocumentProxy | null>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  // Kapsayıcının genişliği: yalnız genişlik değişince (adres çubuğu yüksekliği değil) yeniden çizilir.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => setWidth((w) => {
      const next = Math.floor(el.clientWidth);
      return Math.abs(next - w) > 1 ? next : w;
    });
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
      if (alive) setPages(sizes);
    })().catch((e: unknown) => {
      if (alive) failRef.current(e);
    });
    return () => {
      alive = false;
      doc.current = null;
      void task?.destroy();
    };
  }, [file]);

  // Sayfalar kapsayıcı genişliğinde çizilir; genişlik değişirse önceki çizim iptal edilir.
  useEffect(() => {
    const pdf = doc.current;
    if (!pdf || !pages || width < 50) return;
    let alive = true;
    let current: { cancel: () => void } | null = null;
    (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      for (let i = 0; i < pages.length && alive; i++) {
        const canvas = canvases.current[i];
        if (!canvas) continue;
        const page = await pdf.getPage(i + 1);
        const css = width / page.getViewport({ scale: 1 }).width;
        const base = page.getViewport({ scale: css });
        const ratio = Math.min(dpr, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
        const vp = page.getViewport({ scale: css * ratio });
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const task = page.render({ canvas, viewport: vp, background: '#ffffff' });
        current = task;
        await task.promise;
      }
    })().catch((e: unknown) => {
      if (alive && !(e instanceof Error && e.name === 'RenderingCancelledException')) failRef.current(e);
    });
    return () => {
      alive = false;
      current?.cancel();
    };
  }, [pages, width]);

  return (
    <div ref={box} data-testid="pdf-pages" className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      {pages && width > 0 ? (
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
  );
}

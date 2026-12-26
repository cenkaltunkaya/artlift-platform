'use client';
import { Download, ExternalLink, Eye, FileText, LoaderCircle, Printer, Share2, X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useTranslations } from 'next-intl';
import { forwardRef, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { useWideScreen } from '@/components/ui/accordion';
import { useBackClose } from '@/lib/back-nav';
import { isStandalone } from '@/lib/standalone';
import { ApiError, fetchFile } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fileNameFromDisposition } from '@/lib/content-disposition';
import { useErrorText } from '@/lib/errors';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { PdfPages } from '@/components/pdf-pages';

/**
 * PDF düğmesi (Cenk 19.12, iPhone: "PDF'e tıklayınca açılıyor ama hiçbir düğme yok; ne yazdır ne paylaş ne gönder").
 * Dokununca küçük menü açılır (bilgisayarda açılır liste, telefonda alttan açılan sayfa):
 * - Görüntüle: bilgisayarda yeni sekme; telefonda, tablette ve ana ekran uygulamasında üstünde Kapat / Paylaş / İndir
 *   olan tam ekran önizleme. Önizlemede sayfalar ekran genişliğine sığdırılarak çizilir, iki parmakla büyütülür (PdfPages).
 * - Paylaş: telefonun paylaş menüsü (WhatsApp, e-posta, AirDrop, Yazdır, Dosyalar'a kaydet). Desteklemeyen
 *   tarayıcıda (çoğu bilgisayar) gösterilmez.
 * - İndir: dosya adı sunucudan (Content-Disposition), yoksa `filename`.
 * - Yazdır: paylaş menüsü olmayan yerde (paylaş menüsünde zaten Yazdır var).
 * Görünürlük kuralları çağıran sayfadadır; dosyayı veren uç nokta yetkiyi ayrıca denetler.
 * Liste satırlarının "⋯" menüsünde aynı dört işlem `usePdfMenu` ile tek tek görünür (Cenk 26.12: "PDF yazmasın,
 * görüntüle yazsın").
 */

type Variant = 'primary' | 'secondary' | 'ghost' | 'link';

type Props = {
  url: string;
  /** Sunucu ad göndermezse kullanılacak dosya adı (ör. `TKL-2026-0009.pdf`). */
  filename: string;
  /** Düğme yazısı (iconOnly'de erişilebilir ad). */
  label: string;
  variant?: Variant;
  size?: 'sm' | 'md';
  className?: string;
  iconOnly?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  /** Düğmenin içeriği (varsayılan: ikon + label). */
  children?: ReactNode;
  /** İndirme bitince gösterilecek bilgi (ör. "Ekstre indirildi"). */
  downloadedMessage?: string;
  /** Telefonda/tablette ara menü açılmadan belge doğrudan önizlemede açılır (ekran-portal-12; İndir/Paylaş/Yazdır önizlemenin üstünde). */
  direct?: boolean;
  /** Menü ve önizleme başlığı (verilmezse `label`); ör. "BK-2026-0001 bakım formu". */
  title?: string;
};

const safeFallback = (name: string) => {
  const base = name.replace(/\.pdf$/i, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return `${base || 'belge'}.pdf`;
};

async function loadPdf(url: string, fallback: string): Promise<File> {
  const res = await fetchFile(url);
  const name = fileNameFromDisposition(res.headers.get('content-disposition'), safeFallback(fallback));
  return new File([await res.blob()], name, { type: 'application/pdf' });
}

function saveFile(file: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  // Belgeye eklenmeyen bağlantıda tarayıcı dosya adını yok sayabiliyor.
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function printFile(file: File) {
  const href = URL.createObjectURL(file);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0';
  frame.src = href;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(href, '_blank');
    }
  };
  document.body.appendChild(frame);
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(href);
  }, 60_000);
}

/**
 * Telefonda önizlemedeki sayfaları yazdırır (iPhone'da PDF'i gizli çerçeveden yazdırmak çalışmıyor): yazdırma
 * anında yalnız çizilmiş sayfalar görünür, her biri ayrı kâğıda (globals.css "print-pdf-pages").
 */
function printPages() {
  const root = document.documentElement;
  const done = () => {
    root.classList.remove('print-pdf-pages');
    window.removeEventListener('afterprint', done);
  };
  root.classList.add('print-pdf-pages');
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 60_000);
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const isNotAllowed = (e: unknown) => e instanceof DOMException && e.name === 'NotAllowedError';

/** Telefonun paylaş menüsü dosya paylaşabiliyor mu (WhatsApp, Mail...). */
function useCanShareFiles() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    try {
      const probe = new File([new Blob(['%PDF'])], 'a.pdf', { type: 'application/pdf' });
      setOk(typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [probe] }));
    } catch {
      setOk(false);
    }
  }, []);
  return ok;
}

const coarse = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
/** Bilgisayar tarayıcısı PDF'i kendi görüntüleyicisinde açar; dokunmatikte ve kurulu uygulamada önizleme kullanılır. */
const opensInTab = () => !coarse() && !isStandalone() && window.matchMedia('(min-width: 64rem)').matches;

type Busy = 'share' | 'download' | 'print' | null;

type PdfSource = { url: string; filename: string; title: string };

/**
 * Liste satırı menüsü (`useRecordMenu`) için PDF işlemleri: Görüntüle, Paylaş, İndir, Yazdır.
 *
 * ```tsx
 * const pdf = usePdfMenu();
 * actions: [...pdf.actions({ url, filename, title })]
 * {pdf.element}
 * ```
 */
export function usePdfMenu() {
  const t = useTranslations('common.pdf');
  const errText = useErrorText();
  const canShare = useCanShareFiles();
  const [viewing, setViewing] = useState<PdfSource | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const cache = useRef<{ url: string; promise: Promise<File> } | null>(null);

  const load = (s: PdfSource) => {
    if (cache.current?.url !== s.url) {
      const entry = { url: s.url, promise: loadPdf(s.url, s.filename) };
      entry.promise.catch(() => {
        if (cache.current === entry) cache.current = null;
      });
      cache.current = entry;
    }
    return cache.current.promise;
  };
  const fail = (e: unknown) => toast.error(e instanceof ApiError && e.status !== 500 ? errText(e) : t('failed'));
  const run = async (kind: Exclude<Busy, null>, s: PdfSource, fn: (f: File) => Promise<void> | void) => {
    setBusy(kind);
    const wait = toast.loading(t('preparing'));
    try {
      const file = await load(s);
      toast.dismiss(wait);
      await fn(file);
    } catch (e) {
      toast.dismiss(wait);
      if (!isAbort(e)) fail(e);
    } finally {
      setBusy(null);
      // Menü bir sonraki açılışta güncel belgeyi alsın.
      if (!viewing) cache.current = null;
    }
  };
  const send = (f: File) => navigator.share({ files: [f], title: f.name });
  const share = (s: PdfSource) =>
    run('share', s, async (f) => {
      try {
        await send(f);
      } catch (e) {
        if (!isNotAllowed(e)) throw e;
        // Dosya beklenirken dokunuş süresi doldu (iOS): hazır dosya bildirimdeki düğmeyle tek dokunuşta gider.
        toast(t('ready'), {
          duration: 15_000,
          action: { label: t('shareShort'), onClick: () => void send(f).catch((err: unknown) => !isAbort(err) && fail(err)) },
        });
      }
    });
  const download = (s: PdfSource) => run('download', s, saveFile);
  const view = (s: PdfSource) => {
    if (opensInTab()) window.open(s.url, '_blank', 'noopener');
    else setViewing(s);
  };

  const actions = (s: PdfSource) => [
    { key: 'pdf-view', label: t('view'), icon: <Eye />, onSelect: () => view(s) },
    canShare && { key: 'pdf-share', label: t('shareFile'), icon: <Share2 />, onSelect: () => void share(s) },
    { key: 'pdf-download', label: t('download'), icon: <Download />, onSelect: () => void download(s) },
    // Paylaş menüsü olan telefonda önizleme açılır; üstteki yazıcıyla basılır (PdfButton ile aynı).
    { key: 'pdf-print', label: t('print'), icon: <Printer />, onSelect: () => (canShare && !opensInTab() ? setViewing(s) : void run('print', s, printFile)) },
  ];
  const element = viewing && (
    <PdfViewer
      url={viewing.url}
      label={viewing.title}
      load={() => load(viewing)}
      onClose={() => {
        setViewing(null);
        cache.current = null;
      }}
      canShare={canShare}
      share={() => share(viewing)}
      download={() => download(viewing)}
      busy={busy}
      fail={fail}
    />
  );
  return { actions, element };
}

export function PdfButton({ url, filename, label, variant = 'secondary', size = 'md', className, iconOnly, disabled, icon, children, downloadedMessage, direct, title }: Props) {
  const t = useTranslations('common.pdf');
  const errText = useErrorText();
  const wide = useWideScreen();
  const canShare = useCanShareFiles();
  const [sheet, setSheet] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  /** Açık menü/önizleme süresince bir kez indirilen dosya (paylaş, iOS'ta dokunuşa yakın çağrılmalı). */
  const cache = useRef<{ url: string; promise: Promise<File>; file?: File } | null>(null);

  const load = useCallback(() => {
    if (cache.current?.url !== url) {
      const entry: { url: string; promise: Promise<File>; file?: File } = { url, promise: loadPdf(url, filename) };
      entry.promise.then(
        (f) => (entry.file = f),
        () => {
          if (cache.current === entry) cache.current = null;
        },
      );
      cache.current = entry;
    }
    return cache.current.promise;
  }, [url, filename]);

  const fail = useCallback((e: unknown) => toast.error(e instanceof ApiError && e.status !== 500 ? errText(e) : t('failed')), [errText, t]);

  // Telefonda menü açılınca dosya önceden hazırlanır: iOS paylaş menüsü dokunuştan hemen sonra açılmazsa reddeder.
  useEffect(() => {
    if (sheet && canShare) load().catch(() => undefined);
  }, [sheet, canShare, load]);
  useEffect(() => {
    if (!sheet && !viewer) cache.current = null;
  }, [sheet, viewer]);

  const run = async (kind: Exclude<Busy, null>, fn: (f: File) => Promise<void> | void, closeAfter = true) => {
    setBusy(kind);
    try {
      await fn(await load());
      if (closeAfter) setSheet(false);
    } catch (e) {
      if (!isAbort(e)) fail(e);
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    const ready = cache.current?.url === url ? cache.current.file : undefined;
    setBusy('share');
    try {
      const file = ready ?? (await load());
      await navigator.share({ files: [file], title: file.name });
      setSheet(false);
    } catch (e) {
      if (isAbort(e)) return;
      // Dosya beklenirken dokunuş süresi doldu (iOS): dosya artık hazır, bir dokunuş daha yeter.
      if (isNotAllowed(e) && !ready) toast(t('shareAgain'));
      else fail(e);
    } finally {
      setBusy(null);
    }
  };

  const download = () =>
    run('download', (f) => {
      saveFile(f);
      if (downloadedMessage) toast.success(downloadedMessage);
    });
  const print = () => run('print', printFile);
  const view = () => {
    if (opensInTab()) {
      window.open(url, '_blank', 'noopener');
      setSheet(false);
      return;
    }
    setSheet(false);
    setViewer(true);
  };

  const trigger = (
    <TriggerButton
      variant={variant}
      size={size}
      className={className}
      iconOnly={iconOnly}
      disabled={disabled}
      label={label}
      busy={busy !== null && !sheet && !viewer}
      icon={icon}
      onClick={wide ? undefined : direct ? view : () => setSheet(true)}
      popup={wide ? 'menu' : 'dialog'}
      expanded={wide ? undefined : sheet}
    >
      {children}
    </TriggerButton>
  );

  return (
    <>
      {wide ? (
        <Menu>
          <MenuTrigger asChild>{trigger}</MenuTrigger>
          <MenuContent align="start">
            <MenuItem icon={<Eye />} onSelect={view}>
              {t('view')}
            </MenuItem>
            {canShare && (
              <MenuItem icon={<Share2 />} onSelect={() => void share()}>
                {t('share')}
              </MenuItem>
            )}
            <MenuItem icon={<Download />} onSelect={() => void download()}>
              {t('download')}
            </MenuItem>
            <MenuItem icon={<Printer />} onSelect={() => void print()}>
              {t('print')}
            </MenuItem>
          </MenuContent>
        </Menu>
      ) : (
        trigger
      )}
      {!wide && (
        <Dialog open={sheet} onOpenChange={setSheet} title={title ?? label} icon={<FileText />}>
          <div className="-mx-1 -my-1 flex flex-col gap-2">
            <SheetAction icon={<Eye />} onClick={view}>
              {t('view')}
            </SheetAction>
            {canShare && (
              <SheetAction icon={<Share2 />} onClick={() => void share()} loading={busy === 'share'} disabled={busy !== null}>
                {t('share')}
              </SheetAction>
            )}
            <SheetAction icon={<Download />} onClick={() => void download()} loading={busy === 'download'} disabled={busy !== null}>
              {t('download')}
            </SheetAction>
            {/* Cenk 23.12: Yazdır her yerde görünür. Paylaş menüsü olan telefonda önizleme açılır; üstteki yazıcıyla basılır. */}
            <SheetAction icon={<Printer />} onClick={() => (canShare ? view() : void print())} loading={busy === 'print'} disabled={busy !== null}>
              {t('print')}
            </SheetAction>
          </div>
        </Dialog>
      )}
      {viewer && <PdfViewer url={url} label={title ?? label} load={load} onClose={() => setViewer(false)} canShare={canShare} share={share} download={download} busy={busy} fail={fail} />}
    </>
  );
}

type TriggerProps = {
  variant: Variant;
  size: 'sm' | 'md';
  className?: string;
  iconOnly?: boolean;
  label: string;
  busy: boolean;
  icon?: ReactNode;
  children?: ReactNode;
  popup: 'menu' | 'dialog';
  expanded?: boolean;
  disabled?: boolean;
  onClick?: () => void;
};

const TriggerButton = forwardRef<HTMLButtonElement, TriggerProps>(function TriggerButton({
  variant,
  size,
  className,
  iconOnly,
  label,
  busy,
  icon,
  children,
  popup,
  expanded,
  ...rest
}, ref) {
  const ic = busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : (icon ?? <FileText className={iconOnly ? 'size-5' : 'size-4'} aria-hidden />);
  const cls =
    variant === 'link'
      ? cn('inline font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand', className)
      : iconOnly
        ? cn('inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-brand transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand', className)
        : buttonClass({ variant, size, className });
  return (
    <button
      ref={ref}
      type="button"
      // Radix tetikleyicisi kendi aria-haspopup/aria-expanded değerlerini ekler; telefonda biz veririz.
      aria-haspopup={popup}
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      aria-label={iconOnly ? label : undefined}
      className={cls}
      {...rest}
    >
      {variant === 'link' ? (children ?? label) : (
        <>
          {ic}
          {!iconOnly && (children ?? label)}
        </>
      )}
    </button>
  );
});

function SheetAction({ icon, children, onClick, loading, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; loading?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={loading || undefined}
      className="flex h-14 w-full items-center gap-3.5 rounded-xl border border-line bg-surface px-4 text-start text-base font-medium text-ink transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:bg-canvas disabled:opacity-60"
    >
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-5">
        {loading ? <LoaderCircle className="animate-spin" /> : icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}

/** Telefonda tam ekran önizleme: üstte her zaman Kapat, Paylaş ve İndir (PWA'da düğmesiz PDF ekranına düşmesin). */
function PdfViewer({
  url,
  label,
  load,
  onClose,
  canShare,
  share,
  download,
  busy,
  fail,
}: {
  url: string;
  label: string;
  load: () => Promise<File>;
  onClose: () => void;
  canShare: boolean;
  share: () => Promise<void>;
  download: () => Promise<void>;
  busy: Busy;
  fail: (e: unknown) => void;
}) {
  const t = useTranslations('common.pdf');
  const [file, setFile] = useState<File | null>(null);
  const [standalone, setStandalone] = useState(false);
  useEffect(() => setStandalone(isStandalone()), []);
  // Telefonun geri tuşu belgeyi kapatır, sayfadan çıkarmaz.
  useBackClose(true, onClose, { clean: true });
  /** pdf.js açılamazsa tarayıcının kendi PDF görünümüne (iframe) dönülür. */
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load().then(
      (f) => {
        if (alive) setFile(f);
      },
      (e) => {
        if (!alive) return;
        fail(e);
        onClose();
      },
    );
    return () => {
      alive = false;
    };
    // Önizleme açıkken bir kez yüklenir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src);
  }, [src]);
  const fallback = useCallback(() => {
    if (file) setSrc((s) => s ?? URL.createObjectURL(file));
  }, [file]);

  const bar = 'inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 text-base font-medium text-ink transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60';
  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Content data-testid="pdf-viewer" data-pdf-viewer onInteractOutside={keepOpenOnToast} className="fixed inset-0 z-[60] flex flex-col bg-canvas">
          <div className="flex shrink-0 items-center gap-1 border-b border-line bg-surface px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
            <D.Close className={bar}>
              <X className="size-5" aria-hidden />
              {t('close')}
            </D.Close>
            <D.Title className="min-w-0 flex-1 truncate px-1 text-center text-base font-semibold text-ink">{label}</D.Title>
            <D.Description className="sr-only">{t('viewerTitle', { label })}</D.Description>
            {canShare && (
              <button type="button" className={bar} onClick={() => void share()} disabled={busy !== null} aria-label={t('shareShort')}>
                {busy === 'share' ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Share2 className="size-5" aria-hidden />}
              </button>
            )}
            <button
              type="button"
              className={bar}
              onClick={() => (src || !file ? file && printFile(file) : printPages())}
              disabled={!file}
              aria-label={t('print')}
              title={t('print')}
            >
              <Printer className="size-5" aria-hidden />
            </button>
            <button type="button" className={bar} onClick={() => void download()} disabled={busy !== null} aria-label={t('download')}>
              {busy === 'download' ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Download className="size-5" aria-hidden />}
            </button>
          </div>
          <div className="relative min-h-0 flex-1">
            {src ? (
              <iframe title={t('viewerTitle', { label })} src={src} className="absolute inset-0 size-full border-0 bg-white" />
            ) : file ? (
              <PdfPages file={file} label={label} onFail={fallback} />
            ) : (
              <p className="flex h-full items-center justify-center gap-2 text-sm text-muted" role="status">
                <LoaderCircle className="size-5 animate-spin" aria-hidden />
                {t('preparing')}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-xs text-muted">
            <span className="min-w-0 flex-1">{t('viewerHint')}</span>
            {/* Ana ekran uygulamasında yeni sekme düğmesiz bir sayfa açıyor (Cenk 23.12): orada gösterilmez. */}
            {!standalone && (
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-11 shrink-0 items-center gap-1 font-medium text-brand">
                <ExternalLink className="size-4" aria-hidden />
                {t('openTab')}
              </a>
            )}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

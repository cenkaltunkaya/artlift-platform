'use client';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog as D } from 'radix-ui';
import { useEffect, useState, type Ref } from 'react';
import { useBackClose } from '@/lib/back-nav';
import { cn } from '@/lib/cn';
import { useIsPhone, useVisibleArea } from '@/lib/viewport';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { BottomSearchBar, SearchInput, SearchResults, useSearchBox } from './search/search-box';

/**
 * Üst çubuktaki genel arama (Ctrl+K / ⌘K). Telefonda ekran karartılır, kutu altta (parmağa yakın), sonuçlar üstte durur;
 * tablet ve bilgisayarda ortada pencere. Sonuçlar ve kurallar components/search/use-search.ts'te.
 */
export function GlobalSearch() {
  const t = useTranslations('search');
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Telefonun geri tuşu aramayı kapatır, sayfadan çıkarmaz.
  useBackClose(open, () => setOpen(false));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex size-11 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink md:h-11 md:w-72 lg:h-9 md:justify-start md:gap-2.5 md:border md:border-line md:bg-canvas/60 md:px-3 md:text-sm md:hover:border-ink/15 lg:w-80"
      >
        <Search className="size-5 shrink-0 md:size-4" aria-hidden />
        {/* Telefonda yalnız simge görünür: adı buradan okunur. Geniş ekranda okunan ad görünen yazının kendisidir (hiz-erisilebilirlik-14). */}
        <span className="sr-only md:hidden">{t('open')}</span>
        <span className="hidden min-w-0 flex-1 truncate text-start whitespace-nowrap md:block">{t('button')}</span>
        {/* Klavyesiz (dokunmatik) cihazda kısayol etiketi gösterilmez (ekran-tablet-19). */}
        <kbd className="hidden rounded border border-line bg-surface px-1.5 font-sans text-xs text-muted md:pointer-fine:block">Ctrl K</kbd>
      </button>
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="dialog-overlay fixed inset-0 z-50 bg-night/55 backdrop-blur-sm max-md:bg-surface dark:max-md:bg-night" />
          {phone ? <PhoneSearch onClose={() => setOpen(false)} /> : <Palette onClose={() => setOpen(false)} />}
        </D.Portal>
      </D.Root>
    </>
  );
}

function PhoneSearch({ ref, onClose }: { ref?: Ref<HTMLDivElement>; onClose: () => void }) {
  const t = useTranslations('search');
  const box = useSearchBox(onClose);
  const area = useVisibleArea(true);
  return (
    <D.Content ref={ref} onInteractOutside={keepOpenOnToast} aria-describedby={undefined} style={area ? { top: area.top, height: area.height } : undefined} className={cn('fixed inset-x-0 top-0 z-50 flex h-dvh flex-col bg-surface pt-[env(safe-area-inset-top)] dark:bg-night', !area?.keyboard && 'pb-[env(safe-area-inset-bottom)]')}>
      <D.Title className="sr-only">{t('title')}</D.Title>
      {/* Kutu belge sırasında önce, ekranda altta: ekran okuyucu ve Tab sırası kutudan sonuçlara iner. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse">
        <BottomSearchBar box={box} on autoFocus onCancel={onClose} />
        <SearchResults box={box} phone />
      </div>
    </D.Content>
  );
}

function Palette({ ref, onClose }: { ref?: Ref<HTMLDivElement>; onClose: () => void }) {
  const t = useTranslations('search');
  const tc = useTranslations('common');
  const box = useSearchBox(onClose);
  return (
    <D.Content
      onInteractOutside={keepOpenOnToast}
      ref={ref}
      aria-describedby={undefined}
      className="dialog-content fixed start-1/2 top-[12vh] z-50 flex max-h-[70vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 flex-col rounded-2xl bg-surface shadow-lg ring-1 ring-black/5"
    >
      <D.Title className="sr-only">{t('title')}</D.Title>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-5">
        <Search className="size-5 shrink-0 text-muted" aria-hidden />
        <SearchInput box={box} autoFocus className="h-14 placeholder:text-muted" />
        {box.loading && <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand" />}
        <D.Close className="shrink-0 rounded-md px-2 py-1 text-note text-muted hover:bg-canvas hover:text-ink">{tc('close')}</D.Close>
      </div>
      <SearchResults box={box} />
      <div className="flex shrink-0 items-center gap-4 rounded-b-2xl border-t border-line bg-canvas/60 px-5 py-2.5 text-xs text-muted">
        <span>
          <kbd className="font-sans">↑ ↓</kbd> {t('keys.move')}
        </span>
        <span>
          <kbd className="font-sans">Enter</kbd> {t('keys.open')}
        </span>
        <span>
          <kbd className="font-sans">Esc</kbd> {t('keys.close')}
        </span>
      </div>
    </D.Content>
  );
}

'use client';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useDesktopScreen, useWideScreen } from './accordion';
import { Button } from './button';
import { Dialog } from './dialog';
import { Input } from './field';

/**
 * Telefonda liste üstü (Cenk 19.12: "süzgeçler ve sekmeler sayfayı kaplıyor, asıl liste aşağıda kalıyor").
 * Bilgisayarda (xl+, 1280 px) sayfanın kendi sekme/süzgeç satırı aynen kalır; telefonda ve tablette (denetim 24.12.2026,
 * ekran-tablet-03: yatay tablette süzgeçler 3-4 satır tutup listeyi ekranın dışına itiyordu):
 * - yana kayan sekme satırı yerine tek düğme ("Açık · 3 ▾"), dokununca alttan açılan listede tüm sekmeler ve sayıları;
 * - süzgeç kutuları yerine tek satır: arama + "Süzgeç" düğmesi (açık süzgeç sayısı rozetle), süzgeçler alttan açılan sayfada;
 * - açık süzgeçler satırın altında küçük, tek dokunuşla kaldırılabilen etiketler.
 * Süzgeç durumu sayfada (ve adres çubuğunda) kalır; bu bileşenler yalnız görünümü değiştirir.
 */

/** Süzgeç satırının içindeki sekme düğmesi satırla aynı genişlikte (xl) kaybolur; tek başına kullanılan lg'de. */
const InFilterBar = createContext(false);

export type TabOption<K extends string = string> = {
  key: K;
  label: string;
  /** Sekmenin yanındaki sayı; `null`/yoksa gösterilmez. */
  count?: number | null;
  /** Sayı sıfırdan büyükse kırmızı (ör. gecikenler, fiyat bekleyenler). */
  tone?: 'danger';
};

/** Telefonda sekme satırının yerine geçen tek düğme + alttan açılan seçim listesi. Geniş ekranda hiçbir şey çizmez. */
export function MobileTabSelect<K extends string>({
  label,
  tabs,
  value,
  onChange,
  className,
  iconOnly = false,
}: {
  /** Seçim listesinin başlığı ve düğmenin erişilebilir adının ilk kısmı (ör. "Görünüm"). */
  label: string;
  tabs: TabOption<K>[];
  value: K;
  onChange: (key: K) => void;
  className?: string;
  /** Yalnız süzgeç simgesi (seyrek kullanılan seçimler için); ilk seçenek "hiçbiri" sayılır, başkası seçiliyse düğme yanar. */
  iconOnly?: boolean;
}) {
  const t = useTranslations('common.mobileFilters');
  const inBar = useContext(InFilterBar);
  const lg = useWideScreen();
  const xl = useDesktopScreen();
  const wide = inBar ? xl : lg;
  const [open, setOpen] = useState(false);
  if (wide) return null;
  const cur = tabs.find((x) => x.key === value) ?? tabs[0];
  if (!cur) return null;
  const hot = (x: TabOption<K>) => x.tone === 'danger' && !!x.count;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${cur.label}${cur.count != null ? ` ${cur.count}` : ''}`}
        data-testid="mobile-tab-select"
        onClick={() => setOpen(true)}
        className={cn(
          'inline-flex h-11 shrink-0 items-center rounded-lg border text-base font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
          iconOnly ? 'w-11 justify-center' : 'max-w-[50%] gap-1.5 ps-3 pe-2',
          iconOnly && cur !== tabs[0] ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-ink hover:bg-canvas',
          inBar ? 'xl:hidden' : 'lg:hidden',
          className,
        )}
      >
        {iconOnly ? (
          <SlidersHorizontal className="size-5" aria-hidden />
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-start">{cur.label}</span>
            {cur.count != null && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-xs tabular-nums',
                  hot(cur) ? 'bg-danger text-white' : 'bg-canvas text-muted',
                )}
              >
                {cur.count}
              </span>
            )}
            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
          </>
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={label}>
        <ul className="-mx-2 -my-2 flex flex-col">
          {tabs.map((x) => {
            const on = x.key === value;
            return (
              <li key={x.key}>
                <button
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  onClick={() => {
                    setOpen(false);
                    if (!on) onChange(x.key);
                  }}
                  className={cn(
                    'flex h-12 w-full items-center gap-3 rounded-lg px-3 text-start text-base transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand',
                    on ? 'bg-brand-soft font-semibold text-brand-strong' : 'text-ink',
                    !on && hot(x) && 'text-danger',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{x.label}</span>
                  {x.count != null && (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
                        hot(x) ? 'bg-danger text-white' : 'bg-canvas text-muted',
                      )}
                    >
                      {x.count}
                    </span>
                  )}
                  <span className="flex size-5 shrink-0 items-center justify-center">
                    {on && (
                      <>
                        <Check className="size-5" aria-hidden />
                        <span className="sr-only">{t('current')}</span>
                      </>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Dialog>
    </>
  );
}

export type FilterChip = { key: string; label: string; onRemove: () => void };

/**
 * Liste süzgeç alanı. Geniş ekranda `desktop` olduğu gibi çizilir. Telefonda tek satır: [leading] [arama] [Süzgeç],
 * `children` (süzgeç alanları) alttan açılan sayfada; `chips` açık süzgeçleri ve düğmedeki sayıyı belirler.
 */
export function FilterBar({
  desktop,
  above,
  leading,
  trailing,
  search,
  chips = [],
  onClear,
  children,
  below,
  className = 'border-b border-line p-3',
}: {
  desktop: ReactNode;
  /** Arama satırının üstünde (ör. tek dokunuşla süzen tür düğmeleri). */
  above?: ReactNode;
  /** Arama kutusunun önünde (ör. `MobileTabSelect`). */
  leading?: ReactNode;
  /** Arama kutusunun ardında (ör. simge düğmeli `MobileTabSelect`). */
  trailing?: ReactNode;
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
  chips?: FilterChip[];
  /** Tüm süzgeçleri kaldırır (arama ve sekme hariç). */
  onClear?: () => void;
  /** Alttan açılan süzgeç sayfasının içeriği; yoksa Süzgeç düğmesi çizilmez. */
  children?: ReactNode;
  /** Satırın altında telefonda da görünür kalan ek içerik (ör. sık kullanılan hızlı süzgeç çipleri). */
  below?: ReactNode;
  className?: string;
}) {
  const t = useTranslations('common.mobileFilters');
  const wide = useDesktopScreen();
  const [open, setOpen] = useState(false);
  if (wide) return <>{desktop}</>;
  const count = chips.length;
  return (
    <InFilterBar.Provider value>
    <div className={cn('flex flex-col gap-2 xl:hidden', className)} data-testid="mobile-filter-bar">
      {above}
      <div className="flex items-center gap-2">
        {leading}
        {search && (
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={search.value}
              onChange={(e) => search.onChange(e.target.value)}
              placeholder={search.placeholder}
              aria-label={search.placeholder}
              className="h-11 ps-9"
            />
          </div>
        )}
        {trailing}
        {children && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={count ? t('buttonActive', { count }) : t('button')}
            onClick={() => setOpen(true)}
            className={cn(
              'relative inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border px-3 text-base font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
              count
                ? 'border-brand bg-brand-soft text-brand-strong'
                : 'border-line bg-surface text-ink hover:bg-canvas',
              !search && !leading && 'flex-1',
            )}
          >
            <SlidersHorizontal className="size-5" aria-hidden />
            {/* Arama veya sekme düğmesi varsa yer kazanmak için yalnız ikon + sayı. */}
            {(!search || !leading) && <span>{t('button')}</span>}
            {count > 0 && (
              <span
                aria-hidden
                className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-xs font-semibold text-on-brand tabular-nums"
              >
                {count}
              </span>
            )}
          </button>
        )}
      </div>
      {count > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('title')}>
          {chips.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={c.onRemove}
                aria-label={t('remove', { label: c.label })}
                className="inline-flex h-10 max-w-full items-center gap-1.5 rounded-full bg-brand-soft ps-3.5 pe-3 text-sm text-brand-strong focus-visible:outline-2 focus-visible:outline-brand"
              >
                <span className="truncate">{c.label}</span>
                <X className="size-3.5 shrink-0" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {below}
      {children && (
        <Dialog
          open={open}
          onOpenChange={setOpen}
          title={t('title')}
          footer={
            <>
              <Button size="touch" onClick={() => setOpen(false)}>
                {t('done')}
              </Button>
              {onClear && (
                <Button variant="secondary" size="touch" disabled={!count} onClick={onClear}>
                  {t('clear')}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-4">{children}</div>
        </Dialog>
      )}
    </div>
    </InFilterBar.Provider>
  );
}

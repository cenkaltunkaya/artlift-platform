'use client';
import { QUOTE_TYPES, type QuoteType } from '@artlift/shared';
import { ArrowLeftRight, Building, CalendarDays, Cog, HandCoins, Hammer, Package, Plus, QrCode, ReceiptText, Wrench, type LucideIcon, BookUser, PhoneCall } from 'lucide-react';
import { FaultIcon, MaintenanceIcon } from '@/components/icons';
import { Dialog as D, Popover as P } from 'radix-ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useBackClose } from '@/lib/back-nav';
import { resolveQuickMenu } from '@artlift/shared';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { isFieldPerson } from './nav';
import { useQuickPages, type QuickPage } from './quick-pages';
import { QuickSavedViews } from './saved-views';

export type QuickAction = { key: string; href: string; icon: LucideIcon; label: string; hint?: string; tone?: 'danger'; /** Kişinin eklediği sayfa (Ayarlar > Hızlı menü > Sayfa ekle). */ page?: true };
/** Ekranda görünen bir başlık ve altındaki açık maddeler (kişinin sırası, Ayarlar > Hızlı menü). */
export type QuickSection = { id: string; title: string; items: QuickAction[] };
export type QuickCreate = {
  sections: QuickSection[];
  /** Kapatılanlar dahil tüm izinli sabit oluştur maddeleri (Ctrl+K araması ve ayar ekranı). */
  all: QuickAction[];
  /** Eklenebilecek tüm izinli sayfalar (`p:...`; ayar ekranının "Sayfa ekle" seçicisi). */
  pages: QuickPage[];
};

const QUOTE_ICONS: Record<QuoteType, LucideIcon> = {
  MAINTENANCE: MaintenanceIcon,
  REVISION: Cog,
  REPAIR: Wrench,
  INSTALLATION: Hammer,
  PARTS: Package,
};

/** Açık olan kayıttan bağlam: asansör sayfasındaysa arıza o asansöre, cari sayfasındaysa teklif/tahsilat o cariye açılır. */
function useContext() {
  const pathname = usePathname();
  const id = (prefix: string) => {
    const m = new RegExp(`^/${prefix}/([0-9a-f-]{36})(?:/|$)`).exec(pathname);
    return m?.[1];
  };
  return { elevator: id('elevators'), customer: id('customers') };
}

/**
 * Hızlı oluştur menüsünün içeriği (Cenk 18.12, kullanıcı denemesi): giren kişinin yetkisine göre değişir.
 * Ofis/yetkili: arıza, cari, tahsilat, stok, teklif türleri. Teknisyen: bakım başlat (QR, en üstte; Ar-Ge tur 7), arıza, tahsilat, izin, harcama.
 * Müşteri tarafına gösterilmez (portalda tek büyük "Arıza bildir" düğmesi var).
 */
export function useQuickCreate(): QuickCreate | null {
  const t = useTranslations('quickCreate');
  const tq = useTranslations('quotes.type');
  const can = useCan();
  const isCustomer = useIsCustomer();
  const me = useMe();
  const ctx = useContext();
  const pages = useQuickPages();
  if (isCustomer) return null;
  const q = (k: string, v?: string) => (v ? `?${k}=${v}` : '');
  const main: (QuickAction | false)[] = [
    // Ar-Ge tur 7: teknisyenin en sık işi en üstte.
    isFieldPerson(can) && can('maintenance.perform') && { key: 'maintenance', href: '/field/scan', icon: QrCode, label: t('maintenance') },
    can('fault.open') && { key: 'fault', href: `/faults/new${q('elevator', ctx.elevator)}`, icon: FaultIcon, label: t('fault'), tone: 'danger' },
    can('customer.create') && { key: 'customer', href: '/customers/new', icon: Building, label: t('customer') },
    can('contact.manage') && { key: 'contact', href: '/contacts?new=1', icon: BookUser, label: t('contact') },
    can('call.manage') && { key: 'call', href: '/calls?new=1', icon: PhoneCall, label: t('call') },
    can('payment.collect') &&
      (can('payment.read')
        ? { key: 'payment', href: `/account/payments/new${q('customer', ctx.customer)}`, icon: HandCoins, label: t('payment') }
        : { key: 'payment', href: `/field/payments/new${q('customerId', ctx.customer)}`, icon: HandCoins, label: t('payment') }),
    can('stock.move') && { key: 'stock', href: '/stock/movements/new', icon: ArrowLeftRight, label: t('stock') },
  ];
  const quotes: QuickAction[] = can('quote.create')
    ? QUOTE_TYPES.map((type) => ({
        key: `quote-${type}`,
        href: `/quotes/new?type=${type}${ctx.customer ? `&customer=${ctx.customer}` : ''}`,
        icon: QUOTE_ICONS[type],
        label: tq(type),
        hint: t(`quoteHint.${type}`),
      }))
    : [];
  const personal: (QuickAction | false)[] = [
    can('leave.request') && { key: 'leave', href: '/me/leave/new', icon: CalendarDays, label: t('leave') },
    can('expense.submit') && { key: 'expense', href: '/me/expenses/new', icon: ReceiptText, label: t('expense') },
  ];
  const all = [...main.filter((x): x is QuickAction => !!x), ...quotes, ...personal.filter((x): x is QuickAction => !!x)];
  if (!all.length && !pages.length) return null;
  const pageActions: QuickAction[] = pages.map((p) => ({ key: p.itemKey, href: p.href, icon: p.icon, label: p.label, page: true }));
  const byKey = new Map([...all, ...pageActions].map((x) => [x.key, x]));
  const sections = resolveQuickMenu(me.user.quickMenu, [...all, ...pageActions].map((x) => x.key))
    .map((s) => ({ id: s.id, title: quickSectionTitle(s, t), items: s.items.filter((i) => !i.off).map((i) => byKey.get(i.key)!) }))
    .filter((s) => s.items.length);
  return { sections, all, pages };
}

/** Başlığın görünen adı: kişinin verdiği ad, yoksa sistem başlığının çevirisi. */
export function quickSectionTitle(s: { id: string; title: string | null }, t: (k: 'sectionMain' | 'sectionQuote' | 'sectionPersonal') => string) {
  if (s.title) return s.title;
  return t(s.id === 'quotes' ? 'sectionQuote' : s.id === 'personal' ? 'sectionPersonal' : 'sectionMain');
}

function Tile({ a, onPick, large }: { a: QuickAction; onPick: () => void; large?: boolean }) {
  return (
    <Link
      href={a.href}
      onClick={onPick}
      className={cn(
        'group flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface px-3 text-start transition-colors hover:border-brand/40 hover:bg-brand-soft/60 focus-visible:border-brand focus-visible:outline-none active:scale-[0.98]',
        large ? 'h-16' : 'h-14',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg [&>svg]:size-5',
          a.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand',
        )}
      >
        <a.icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{a.label}</span>
        {a.hint && <span className="block truncate text-xs leading-4 text-muted">{a.hint}</span>}
      </span>
    </Link>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-4 first:pt-0" data-testid="quick-section">
      <h3 className="pb-2 text-xs font-semibold tracking-wider text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Menünün gövdesi; masaüstünde açılır kutuda, telefonda alttan açılan sayfada aynıdır. */
export function QuickCreatePanel({ data, onPick }: { data: QuickCreate; onPick: () => void }) {
  return (
    <div>
      {data.sections.map((sec) => (
        <Section key={sec.id} title={sec.title}>
          <div className="grid grid-cols-2 gap-2">
            {sec.items.map((a) => (
              <Tile key={a.key} a={a} onPick={onPick} large={!!a.hint} />
            ))}
          </div>
        </Section>
      ))}
      {/* urun-33: adıyla kaydedilen süzgeçler menüden de tek dokunuşla açılır */}
      <QuickSavedViews hrefs={data.pages.map((p) => p.href)} onPick={onPick} />
    </div>
  );
}

// Tablet ve üstü (768 px): düğmenin altında açılır kutu; telefonda alttan açılan sayfa.
const DESKTOP = '(min-width: 768px)';

/**
 * Üst çubuktaki "+ Oluştur" düğmesi. Geniş ekranda düğmenin altında açılır kutu,
 * telefonda alttan açılan sayfa. Alt+N her sayfada açar (Elif, ofis: "telefon çalarken tek tık").
 * `sheetOpen`/`setSheetOpen` alt sekme çubuğundaki "+" ile ortaktır.
 */
export function QuickCreateButton({ data, sheetOpen, setSheetOpen, compact }: { data: QuickCreate; sheetOpen: boolean; setSheetOpen: (o: boolean) => void; compact: boolean }) {
  const t = useTranslations('quickCreate');
  const [pop, setPop] = useState(false);
  const pathname = usePathname();
  // Telefonun geri tuşu alttan açılan sayfayı kapatır, sayfadan çıkarmaz (ekran-telefon-02).
  const dismissSheet = useBackClose(sheetOpen, () => setSheetOpen(false), { clean: true });
  useEffect(() => {
    setPop(false);
    setSheetOpen(false);
  }, [pathname, setSheetOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') {
        e.preventDefault();
        if (window.matchMedia(DESKTOP).matches) setPop((o) => !o);
        else setSheetOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setSheetOpen]);
  const openFromButton = () => {
    if (window.matchMedia(DESKTOP).matches) setPop((o) => !o);
    else setSheetOpen(true);
  };
  return (
    <>
      <P.Root open={pop} onOpenChange={setPop}>
        <P.Anchor asChild>
          <button
            type="button"
            onClick={openFromButton}
            aria-haspopup="dialog"
            aria-expanded={pop || sheetOpen}
            aria-label={t('open')}
            title={t('open')}
            className={cn(
              'h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand text-sm font-medium text-on-brand shadow-sm shadow-brand/30 transition-colors hover:bg-brand-strong active:scale-95',
              compact ? 'hidden md:inline-flex md:px-3.5' : 'inline-flex w-9 sm:w-auto sm:px-3.5',
            )}
          >
            <Plus className="size-5" strokeWidth={2.25} aria-hidden />
            <span className={cn(compact ? '' : 'hidden sm:inline')}>{t('button')}</span>
          </button>
        </P.Anchor>
        <P.Portal>
          <P.Content
            align="start"
            sideOffset={8}
            aria-label={t('title')}
            collisionPadding={12}
            className="z-50 max-h-(--radix-popover-content-available-height) w-[30rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-lg data-[state=open]:animate-[dialog-fade-in_140ms_ease-out]"
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-base font-semibold text-ink">{t('title')}</p>
              <kbd className="rounded border border-line bg-canvas px-1.5 font-sans text-xs text-muted">Alt N</kbd>
            </div>
            <QuickCreatePanel data={data} onPick={() => setPop(false)} />
          </P.Content>
        </P.Portal>
      </P.Root>
      <D.Root open={sheetOpen} onOpenChange={(o) => (o ? setSheetOpen(true) : dismissSheet())}>
        <D.Portal>
          {/*
           * Alt sekme çubuğu varken (Cenk 19.12): sayfa alt çubuğun hemen üstünden, "+" düğmesinin arkasından
           * çıkar; alt çubuk ve "+" üstte ve görünür kalır, sayfanın altı ile çubuğun üstü tek çizgidir.
           */}
          <D.Overlay className={cn('dialog-overlay fixed inset-x-0 top-0 z-50 bg-night/55 backdrop-blur-sm md:hidden', compact ? TAB_BOTTOM : 'bottom-0')} />
          <D.Content
            data-testid="quick-sheet"
            onInteractOutside={keepOpenOnToast}
            onPointerDownOutside={(e) => {
              // "+" düğmesine basmak sayfayı kapatır (düğmenin kendi tıklaması); burada ayrıca kapatıp yeniden açmasın.
              if ((e.target as Element | null)?.closest?.('[data-quick-tab]')) e.preventDefault();
            }}
            className={cn(
              'fixed inset-x-0 z-50 flex flex-col rounded-t-3xl bg-surface shadow-lg ring-1 ring-black/5 md:hidden',
              compact ? cn('quick-sheet max-h-[calc(100dvh-4rem-var(--tabbar-safe)-3rem)]', TAB_BOTTOM) : 'dialog-content bottom-0 max-h-[88dvh]',
            )}
          >
            {!compact && <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line" />}
            <div className="flex shrink-0 items-center justify-between px-5 pt-4 pb-3">
              <D.Title className="text-lg font-semibold tracking-tight text-ink">{t('title')}</D.Title>
              <D.Description className="sr-only">{t('description')}</D.Description>
              <D.Close className="rounded-lg px-2 py-1 text-sm font-medium text-muted hover:bg-canvas">{t('close')}</D.Close>
            </div>
            <div className={cn('min-h-0 flex-1 overflow-y-auto px-5', compact ? 'pb-4' : 'pb-[max(1.25rem,env(safe-area-inset-bottom))]')}>
              <QuickCreatePanel data={data} onPick={() => setSheetOpen(false)} />
            </div>
          </D.Content>
        </D.Portal>
      </D.Root>
    </>
  );
}

/** Alt sekme çubuğunun yüksekliği (panel-shell --tabbar-h ile aynı); sayfa bu çizgiden açılır. */
const TAB_BOTTOM = 'bottom-[calc(4rem+var(--tabbar-safe))]';

/** Alt sekme çubuğunun ortasındaki yuvarlak "+" düğmesi. Sayfa açıkken "×" olur ve kapatır. */
export function QuickCreateTab({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useTranslations('quickCreate');
  return (
    <button
      type="button"
      data-quick-tab
      onClick={onToggle}
      aria-label={open ? t('close') : t('open')}
      aria-expanded={open}
      className="group flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-muted"
    >
      <span className="flex size-11 -translate-y-1 items-center justify-center rounded-full bg-brand text-on-brand shadow-lg ring-4 shadow-brand/40 ring-surface dark:ring-night transition-transform duration-150 group-active:scale-90">
        <Plus className={cn('size-6 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-45')} strokeWidth={2.5} aria-hidden />
      </span>
    </button>
  );
}

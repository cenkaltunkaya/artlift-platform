'use client';
import { DropdownMenu as M } from 'radix-ui';
import { MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { isStandalone } from '@/lib/standalone';
import { useBackClose } from '@/lib/back-nav';
import { MediaViewer, type MediaItem } from '@/components/ui/media-viewer';
import { Dialog } from './dialog';

/**
 * Basılı tutma menüsü (Cenk 22.12): kayda (satır/kart) parmakla ~0,45 sn basılı tutunca, masaüstünde sağ tıkla,
 * klavyede Menü tuşu / Shift+F10 ile ya da satırdaki "⋯" düğmesiyle o kayda ait hızlı işlemler açılır. iPhone'un kendi
 * "Aç / Okuma Listesine Ekle / Bağlantıyı Kopyala / Paylaş" menüsü bu satırlarda çıkmaz; kısa dokunma kaydı açmaya devam
 * eder. Telefonda alttan açılan sayfa, masaüstünde imlecin yanında küçük menü.
 *
 * Menü yalnız kolaylıktır: her işlem kaydın sayfasındaki düğmeyle aynı uç noktayı ve izni kullanır; sunucu yine denetler.
 */
export type RecordAction = {
  key: string;
  label: string;
  icon?: ReactNode;
  /** Uygulama içi adres ya da tel:/mailto:/https bağlantısı. */
  href?: string;
  /** Yeni sekmede açılır (WhatsApp, PDF). */
  newTab?: boolean;
  onSelect?: () => void;
  /** Geri dönülmez işlem (Sil, İptal et): kırmızı yazılır; onay penceresi işlemin kendisindedir. */
  danger?: boolean;
};

export type RecordMenuSpec = {
  /** Menünün üstünde kaydın adı. */
  title: string;
  /** Numarası / kısa bilgisi. */
  subtitle?: string;
  icon?: ReactNode;
  /** `false`/`null` olanlar atlanır (yetki veya durum uygun değil). */
  actions: (RecordAction | false | null | undefined | '' | 0)[];
};

type Open = { mode: 'sheet' | 'popup'; x: number; y: number; align: 'start' | 'end'; spec: Resolved; back: HTMLElement | null };
type Resolved = Omit<RecordMenuSpec, 'actions'> & { actions: RecordAction[] };

/** Basılı tutma süresi ve parmağın oynayabileceği mesafe (kaydırmayla karışmasın). */
export const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE = 10;

const resolve = (s: RecordMenuSpec): Resolved => ({ ...s, actions: s.actions.filter((a): a is RecordAction => !!a) });
const narrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;
const isInternal = (href: string) => href.startsWith('/');
/** Tehlikeli işlemler (İptal, Sil) öncekilerden çizgiyle ayrılır: yanlışlıkla seçilmesin (ekran-tablet-12). */
const dangerStart = (actions: RecordAction[], i: number) => i > 0 && !!actions[i]!.danger && !actions[i - 1]!.danger;

/**
 * Bir listedeki bütün satırlar için tek menü. `spec(row)` menü açılırken çağrılır (her zaman güncel veriyle).
 *
 * ```tsx
 * const menu = useRecordMenu<Row>((r) => ({ title: r.name, actions: [...] }));
 * <li {...menu.bind(r)}> ... {menu.button(r)} </li>
 * {menu.element}
 * ```
 */
export function useRecordMenu<T>(spec: (row: T) => RecordMenuSpec) {
  const t = useTranslations('recordMenu');
  const specRef = useRef(spec);
  specRef.current = spec;
  const [open, setOpen] = useState<Open | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const lastTouch = useRef(0);
  const suppressClick = useRef(0);

  const cancelPress = useCallback(() => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancelPress, [cancelPress]);

  const show = useCallback((row: T, o: Omit<Open, 'spec'>) => {
    const s = resolve(specRef.current(row));
    if (!s.actions.length) return;
    setOpen({ ...o, spec: s });
  }, []);

  const anchorOf = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    return { x: rtl ? r.left : r.right, y: r.bottom };
  };

  const bind = (row: T) => {
    if (!resolve(specRef.current(row)).actions.length) return {};
    return {
      'data-record-menu': '',
      // Yeni bir dokunuş, önceki uzun basmanın tıklama engelini kaldırır.
      onPointerDownCapture: () => {
        suppressClick.current = 0;
      },
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') return;
        lastTouch.current = Date.now();
        cancelPress();
        const el = e.currentTarget;
        const { clientX: x, clientY: y } = e;
        press.current = {
          x,
          y,
          timer: setTimeout(() => {
            press.current = null;
            suppressClick.current = Date.now() + 900;
            try {
              navigator.vibrate?.(12);
            } catch {
              /* titreşim desteklenmiyor */
            }
            show(row, { mode: 'sheet', x, y, align: 'start', back: el });
          }, LONG_PRESS_MS),
        };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE) cancelPress();
      },
      onPointerUp: cancelPress,
      onPointerCancel: cancelPress,
      onPointerLeave: cancelPress,
      onContextMenu: (e: MouseEvent<HTMLElement>) => {
        // Telefonun kendi menüsü (bağlantı önizleme, kopyala, paylaş) çıkmasın.
        e.preventDefault();
        if (Date.now() - lastTouch.current < 1500) return; // dokunmatikte süreölçer açar
        if (open) return;
        const keyboard = e.clientX === 0 && e.clientY === 0;
        const at = keyboard ? anchorOf(e.currentTarget) : { x: e.clientX, y: e.clientY };
        show(row, { mode: 'popup', ...at, align: keyboard ? 'end' : 'start', back: e.currentTarget });
      },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        // Uzun basmadan sonra parmak kalkınca kayıt açılmasın.
        if (Date.now() < suppressClick.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const target = e.target as HTMLElement;
          show(row, { mode: narrow() ? 'sheet' : 'popup', ...anchorOf(target), align: 'end', back: target });
        }
      },
    };
  };

  /** Satırdaki "⋯" düğmesi: aynı menüyü açar (keşfedilebilirlik ve klavye). */
  const button = (row: T, className?: string) => {
    const s = resolve(specRef.current(row));
    if (!s.actions.length) return null;
    return (
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={t('more', { name: s.title })}
        title={t('moreShort')}
        data-testid="record-menu-button"
        onPointerDown={(e) => {
          e.stopPropagation();
          // Parmakla (tablet dahil) dokunulduysa menü büyük satırlı sayfa olarak açılır (ekran-tablet-12).
          if (e.pointerType !== 'mouse') lastTouch.current = Date.now();
        }}
        onContextMenu={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          const touch = Date.now() - lastTouch.current < 1500 || narrow();
          show(row, { mode: touch ? 'sheet' : 'popup', ...anchorOf(el), align: 'end', back: el });
        }}
        className={cn(
          'relative z-10 flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-canvas hover:text-ink focus-visible:text-ink',
          className,
        )}
      >
        <MoreHorizontal className="size-5" aria-hidden />
      </button>
    );
  };

  const close = () => setOpen(null);
  // Açılır kutu tıklanan noktaya sabitlenir; ekran dönünce / pencere boyutu değişince eski yerinde asılı kalmasın.
  const popupOpen = open?.mode === 'popup';
  useEffect(() => {
    if (!popupOpen) return;
    const shut = () => setOpen(null);
    window.addEventListener('resize', shut);
    return () => window.removeEventListener('resize', shut);
  }, [popupOpen]);
  // Telefonda PDF / dosya bağlantıları (ör. "PDF indir") yeni sekme yerine Kapat düğmeli görüntüleyicide açılır:
  // ana ekran uygulamasında yeni sekme düğmesiz bir sayfaya düşürüyordu (Cenk 23.12).
  const [viewing, setViewing] = useState<MediaItem | null>(null);
  const element = (
    <>
      {open && <RecordMenuView open={open} onClose={close} onView={setViewing} />}
      {viewing && <MediaViewer items={[viewing]} onClose={() => setViewing(null)} />}
    </>
  );
  return { bind, button, element, close };
}

function RecordMenuView({ open, onClose, onView }: { open: Open; onClose: () => void; onView: (item: MediaItem) => void }) {
  const t = useTranslations('recordMenu');
  const router = useRouter();
  const { spec } = open;
  const restore = (e: Event) => {
    e.preventDefault();
    if (open.back?.isConnected) open.back.focus({ preventScroll: true });
  };
  const run = (a: RecordAction) => {
    onClose();
    if (a.onSelect) {
      // Menü kapanırken açılacak pencere odak kapanına takılmasın.
      setTimeout(a.onSelect, 0);
    } else if (a.href && isInternal(a.href) && a.newTab) onView({ url: a.href, label: a.label, kind: 'file' });
    else if (a.href && isInternal(a.href)) router.push(a.href);
  };

  if (open.mode === 'popup') {
    return (
      <M.Root open onOpenChange={(o) => !o && onClose()}>
        <M.Trigger asChild>
          <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: open.x, top: open.y }} />
        </M.Trigger>
        <M.Portal>
          <M.Content
            align={open.align}
            sideOffset={4}
            collisionPadding={8}
            aria-label={t('label', { name: spec.title })}
            onCloseAutoFocus={restore}
            className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-56 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg"
          >
            <div className="border-b border-line px-2.5 pt-1.5 pb-2" data-testid="record-menu-title">
              <p className="max-w-72 truncate text-sm font-semibold">{spec.title}</p>
              {spec.subtitle && <p className="max-w-72 truncate text-xs text-muted">{spec.subtitle}</p>}
            </div>
            <div className="pt-1">
              {spec.actions.map((a, i) => {
                const cls = cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none select-none data-[highlighted]:bg-canvas',
                  a.danger && 'text-danger',
                );
                const body = (
                  <>
                    {a.icon && <span className={cn('[&>svg]:size-4', a.danger ? 'text-danger' : 'text-muted')}>{a.icon}</span>}
                    {a.label}
                  </>
                );
                // Ana ekran uygulamasında yeni sekme düğmesiz bir sayfa açar: uygulama içi PDF, Kapat düğmeli
                // görüntüleyicide açılır (denetim 24.12, web-kod-13). Tarayıcıda yeni sekme olağan kalır.
                const item = a.href && (!isInternal(a.href) || (a.newTab && !isStandalone())) ? (
                  <M.Item key={a.key} asChild className={cls} onSelect={onClose}>
                    <a href={a.href} {...(a.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                      {body}
                    </a>
                  </M.Item>
                ) : (
                  <M.Item key={a.key} className={cls} onSelect={() => run(a)}>
                    {body}
                  </M.Item>
                );
                return dangerStart(spec.actions, i) ? [<M.Separator key={`${a.key}-sep`} className="mx-1 my-1 h-px bg-line" />, item] : item;
              })}
            </div>
          </M.Content>
        </M.Portal>
      </M.Root>
    );
  }

  return <RecordSheet open={open} onClose={onClose} onRun={run} restore={restore} />;
}

/** Telefonda alttan açılan sayfa: büyük dokunma alanları, oklarla gezilir, Esc kapatır. */
function RecordSheet({ open, onClose, onRun, restore }: { open: Open; onClose: () => void; onRun: (a: RecordAction) => void; restore: (e: Event) => void }) {
  const t = useTranslations('recordMenu');
  const list = useRef<HTMLDivElement>(null);
  // Telefonun geri tuşu basılı tutma menüsünü kapatır, sayfadan çıkarmaz (ekran-telefon-02).
  const dismiss = useBackClose(true, onClose);
  /**
   * Sayfada kalan işlem (pencere açan, onay soran): önce geri tuşu bekçisi geçmişten alınır, sonra işlem başlar. Yoksa
   * bekçi geçmişte kalır ve sonraki "‹ Geri" boşa gider (Cenk 26.12.2026 cari sayfası ⋯ menüsü).
   */
  const pick = (a: RecordAction) => {
    if (!a.onSelect) return onRun(a);
    const select = a.onSelect;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      window.removeEventListener('popstate', start);
      setTimeout(select, 0);
    };
    window.addEventListener('popstate', start);
    setTimeout(start, 300);
    dismiss();
  };
  // Uzun basmadan kalkan parmağın "tıklaması" alttan açılan sayfadaki işleme düşmesin: yalnız sayfada başlayan dokunuş
  // (ya da klavye) işlem seçer.
  const armed = useRef(false);
  const guard = (e: MouseEvent<HTMLElement>) => {
    if (e.detail !== 0 && !armed.current) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
    return true;
  };
  const { spec } = open;
  const items = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      all[(n + all.length) % all.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
  };
  const cls = (a: RecordAction) =>
    cn(
      'flex min-h-13 w-full items-center gap-3.5 rounded-xl px-3 text-start text-base font-medium transition-colors outline-none hover:bg-canvas focus-visible:bg-canvas focus-visible:ring-2 focus-visible:ring-brand/40 active:bg-canvas',
      a.danger ? 'text-danger' : 'text-ink',
    );
  const icon = (a: RecordAction) =>
    a.icon && (
      <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg [&>svg]:size-5', a.danger ? 'bg-danger-soft text-danger' : 'bg-canvas text-brand')}>
        {a.icon}
      </span>
    );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && dismiss()}
      title={spec.title}
      description={spec.subtitle}
      icon={spec.icon}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        items()[0]?.focus({ preventScroll: true });
      }}
      onCloseAutoFocus={restore}
    >
      <div
        ref={list}
        role="menu"
        aria-label={t('label', { name: spec.title })}
        onKeyDown={onKey}
        onPointerDownCapture={() => {
          armed.current = true;
        }} className="-mx-2 -my-2 flex flex-col pb-[env(safe-area-inset-bottom)]">
        {spec.actions.map((a, i) => [
          dangerStart(spec.actions, i) && <div key={`${a.key}-sep`} role="separator" className="mx-3 mt-2 mb-1.5 h-px bg-line" />,
          a.href && !isInternal(a.href) ? (
            <a key={a.key} role="menuitem" href={a.href} onClick={(e) => guard(e) && onClose()} className={cls(a)} {...(a.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
              {icon(a)}
              {a.label}
            </a>
          ) : a.href && !a.newTab ? (
            <Link key={a.key} role="menuitem" href={a.href} onClick={(e) => guard(e) && onClose()} className={cls(a)}>
              {icon(a)}
              {a.label}
            </Link>
          ) : (
            <button key={a.key} type="button" role="menuitem" onClick={(e) => guard(e) && pick(a)} className={cls(a)}>
              {icon(a)}
              {a.label}
            </button>
          ),
        ])}
      </div>
    </Dialog>
  );
}

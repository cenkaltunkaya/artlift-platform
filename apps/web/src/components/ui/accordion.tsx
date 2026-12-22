'use client';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';

/**
 * Uzun ayar sayfaları için tek açık bölümlü akordeon. Her bölüm bir `Card`; kartın ilk çocuğu `CardHeader`
 * başlık satırı olur ve tıklanınca kart açılır, diğer açık kart kapanır. Adres çubuğundaki #bölüm açılışta açılır.
 * `mobileOnly`: yalnız telefonda/tablette akordeon; geniş ekranda (lg+) her şey açık ve başlıklar düz kalır
 * (Cenk 19.12: cari ve asansör detayı telefonda çok uzuyor). `FormSection` de `id` verilince aynı grupta katlanır.
 */
type GroupCtx = { isOpen: (key: string) => boolean; toggle: (key: string) => void; show: (key: string) => void; off: boolean };
const Group = createContext<GroupCtx | null>(null);
type ItemCtx = { open: boolean; toggle: () => void; controls?: string };
const Item = createContext<ItemCtx | null>(null);

/** CardHeader bu bilgiyle başlığı düğmeye çevirir. */
export const useAccordionItem = () => useContext(Item);

const WIDE = '(min-width: 64rem)';
const subscribeWide = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
/** Geniş ekran (Tailwind `lg`) mı? Sunucuda ve ilk çizimde telefon varsayılır. */
export function useWideScreen() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
}

/**
 * `multiple`: birden çok bölüm aynı anda açık kalabilir (uzun formlar: zorunlu bölümler açık gelir, isteğe bağlılar
 * kapalı; Cenk 22.12). Verilmezse tek açık akordeon: biri açılınca diğeri kapanır.
 */
export function AccordionGroup({
  children,
  defaultOpen = null,
  mobileOnly = false,
  multiple = false,
}: {
  children: ReactNode;
  defaultOpen?: string | string[] | null;
  mobileOnly?: boolean;
  multiple?: boolean;
}) {
  const [open, setOpen] = useState<string[]>(() => (defaultOpen === null ? [] : Array.isArray(defaultOpen) ? defaultOpen : [defaultOpen]));
  const wide = useWideScreen();
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (key) setOpen((cur) => (multiple ? [...new Set([...cur, key])] : [key]));
  }, [multiple]);
  const toggle = useCallback(
    (key: string) => setOpen((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : multiple ? [...cur, key] : [key])),
    [multiple],
  );
  const show = useCallback((key: string) => setOpen((cur) => (cur.includes(key) ? cur : multiple ? [...cur, key] : [key])), [multiple]);
  const isOpen = useCallback((key: string) => open.includes(key), [open]);
  return <Group.Provider value={{ isOpen, toggle, show, off: mobileOnly && wide }}>{children}</Group.Provider>;
}

/** Açılan bölümün başlığı ekranın üstüne gelsin (üstteki bölüm kapanınca sayfa kaymasın diye). */
function useScrollOnOpen(ref: RefObject<HTMLElement | null>, open: boolean) {
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current && ref.current) {
      const el = ref.current;
      requestAnimationFrame(() => {
        if (el.getBoundingClientRect().top < 72) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    }
    wasOpen.current = open;
  }, [open, ref]);
}

export function AccordionItem({ id, children }: { id: string; children: ReactNode }) {
  const group = useContext(Group);
  const ref = useRef<HTMLDivElement>(null);
  const domId = useId();
  const open = !!group?.isOpen(id);
  useScrollOnOpen(ref, open);
  const toggle = useCallback(() => group?.toggle(id), [group, id]);
  if (group?.off) return <div className="min-w-0 empty:hidden">{children}</div>;
  return (
    <Item.Provider value={{ open, toggle, controls: domId }}>
      <div
        ref={ref}
        id={domId}
        data-open={open || undefined}
        className={ITEM_CLASS}
      >
        {children}
      </div>
    </Item.Provider>
  );
}

/**
 * Form bölümünün (FormSection) gruptaki açık/kapalı durumu. Grup yoksa, geniş ekransa veya `id` verilmemişse null
 * döner ve bölüm her zaman açık çizilir.
 */
export function useAccordionSection(id: string | undefined, ref: RefObject<HTMLElement | null>) {
  const g = useContext(Group);
  const open = !!id && !!g?.isOpen(id);
  useScrollOnOpen(ref, open && !g?.off);
  if (!id || !g || g.off) return null;
  return { open, toggle: () => g.toggle(id), show: () => g.show(id) };
}

/**
 * Kaydet'e basıldığında hatalı alan kapalı bir bölümdeyse o bölümü açar ve alana odaklanır.
 * `handleSubmit(onValid, reveal)` biçiminde kullanılır; grup yoksa bir şey yapmaz.
 */
export function useRevealInvalid(formRef: RefObject<HTMLFormElement | null>) {
  const g = useContext(Group);
  return useCallback(
    (errors: Record<string, unknown>) => {
      const form = formRef.current;
      if (!form || !g || g.off) return;
      const names = new Set(Object.keys(errors));
      const target = [...form.querySelectorAll<HTMLElement>('[name]')].find((el) => names.has(el.getAttribute('name') ?? '')) ?? null;
      const section = (target ?? form.querySelector('[data-accordion-section]'))?.closest('[data-accordion-section]');
      const key = section?.getAttribute('data-accordion-section');
      if (!key) return;
      g.show(key);
      requestAnimationFrame(() => requestAnimationFrame(() => target?.focus()));
    },
    [g, formRef],
  );
}

/** Görünüm globals.css `.acc-item` içinde: açıkken renkli çerçeve/başlık, gövde yumuşak açılır (Cenk 22.12). */
const ITEM_CLASS = 'acc-item empty:hidden min-w-0 scroll-mt-20';

/**
 * Bağımsız açılır-kapanır kart (birden çok bölüm aynı anda açık olabilir; uzun formlar için).
 * Açık/kapalı durumu dışarıdan yönetilir; kapalıyken başlıkta özet gösterilebilir (CardHeader description).
 */
export function FoldItem({ open, onToggle, children, id }: { open: boolean; onToggle: () => void; children: ReactNode; id?: string }) {
  return (
    <Item.Provider value={{ open, toggle: onToggle, controls: id }}>
      <div id={id} data-open={open || undefined} className={ITEM_CLASS}>
        {children}
      </div>
    </Item.Provider>
  );
}

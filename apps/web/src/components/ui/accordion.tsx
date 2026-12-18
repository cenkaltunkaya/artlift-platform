'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Uzun ayar sayfaları için tek açık bölümlü akordeon. Her bölüm bir `Card`; kartın ilk çocuğu `CardHeader`
 * başlık satırı olur ve tıklanınca kart açılır, diğer açık kart kapanır. Adres çubuğundaki #bölüm açılışta açılır.
 */
type GroupCtx = { open: string | null; toggle: (key: string) => void };
const Group = createContext<GroupCtx | null>(null);
type ItemCtx = { open: boolean; toggle: () => void };
const Item = createContext<ItemCtx | null>(null);

/** CardHeader bu bilgiyle başlığı düğmeye çevirir. */
export const useAccordionItem = () => useContext(Item);

export function AccordionGroup({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (key) setOpen(key);
  }, []);
  const toggle = useCallback((key: string) => setOpen((cur) => (cur === key ? null : key)), []);
  return <Group.Provider value={{ open, toggle }}>{children}</Group.Provider>;
}

export function AccordionItem({ id, children }: { id: string; children: ReactNode }) {
  const group = useContext(Group);
  const ref = useRef<HTMLDivElement>(null);
  const open = group?.open === id;
  const wasOpen = useRef(open);
  useEffect(() => {
    // Açılan bölümün başlığı ekranın üstüne gelsin (üstteki bölüm kapanınca sayfa kaymasın diye).
    if (open && !wasOpen.current && ref.current) {
      const el = ref.current;
      requestAnimationFrame(() => {
        if (el.getBoundingClientRect().top < 72) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    }
    wasOpen.current = open;
  }, [open]);
  const toggle = useCallback(() => group?.toggle(id), [group, id]);
  return (
    <Item.Provider value={{ open, toggle }}>
      <div
        ref={ref}
        data-open={open || undefined}
        className={ITEM_CLASS}
      >
        {children}
      </div>
    </Item.Provider>
  );
}

const ITEM_CLASS =
  'scroll-mt-20 [&:not([data-open])>*]:transition-colors [&:not([data-open])>*:hover]:border-brand/40 [&:not([data-open])>*>:first-child]:border-b-0 [&:not([data-open])>*>:not(:first-child)]:hidden';

/**
 * Bağımsız açılır-kapanır kart (birden çok bölüm aynı anda açık olabilir; uzun formlar için).
 * Açık/kapalı durumu dışarıdan yönetilir; kapalıyken başlıkta özet gösterilebilir (CardHeader description).
 */
export function FoldItem({ open, onToggle, children, id }: { open: boolean; onToggle: () => void; children: ReactNode; id?: string }) {
  return (
    <Item.Provider value={{ open, toggle: onToggle }}>
      <div id={id} data-open={open || undefined} className={ITEM_CLASS}>
        {children}
      </div>
    </Item.Provider>
  );
}

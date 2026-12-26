'use client';
import { onGuard, pushGuard, retireGuard } from '@/lib/nav-stack';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';

/**
 * Uzun ayar sayfaları için tek açık bölümlü akordeon. Her bölüm bir `Card`; kartın ilk çocuğu `CardHeader`
 * başlık satırı olur ve tıklanınca kart açılır, diğer açık kart kapanır. Adres çubuğundaki #bölüm açılışta açılır.
 * `mobileOnly`: yalnız telefonda/tablette akordeon; geniş ekranda (lg+) her şey açık ve başlıklar düz kalır
 * (Cenk 19.12: cari ve asansör detayı telefonda çok uzuyor). `FormSection` de `id` verilince aynı grupta katlanır.
 */
type GroupCtx = { open: string | null; toggle: (key: string) => void; show: (key: string) => void; off: boolean; compact: boolean; separate: boolean };
const Group = createContext<GroupCtx | null>(null);
/** `compact`: başlık tek satırlık ayar satırı olur; açıklama ve düğmeler yalnız açıkken görünür. */
type ItemCtx = {
  open: boolean;
  toggle: () => void;
  controls?: string;
  compact?: boolean;
  /**
   * Kayıt sayfasının telefon akordeonu (Cenk 26.12.2026: "oka basarken yandaki düğmeye mi basacağım"): başlık satırında
   * yalnız aç/kapat vardır, satırın her yeri açar; düğmeler kart açılınca başlığın altında kendi satırında durur.
   */
  separate?: boolean;
};
const Item = createContext<ItemCtx | null>(null);

/**
 * Yeni kayıt formlarında telefonda adım adım ilerleme (Cenk 20.12: "stok bilgileri bir sayfada, İleri, fiyat bilgileri...").
 * `FormSteps` içindeki `id`'li her `FormSection` bir adım olur; yalnız o anki adım görünür, diğerleri gizli ama yerinde
 * kalır (form değerleri kaybolmaz). `FormActions` son adıma kadar Geri / İleri gösterir; İleri o adımdaki alanları
 * denetler. Tablet ve bilgisayarda (md+, 768 px) bölümler tek sayfada alt alta durur (denetim 24.12.2026,
 * ekran-tablet-16: dikey tablette adım adım form gereksiz dokunuş ve yarısı boş ekran demekti).
 */
type StepInfo = { id: string; title: string; el: HTMLElement };
type StepsCtx = {
  current: string | null;
  index: number;
  steps: { id: string; title: string }[];
  register: (s: StepInfo) => () => void;
  go: (id: string) => void;
  next: () => Promise<void>;
  back: () => void;
  /** İlk adıma döner (ör. "Kaydet ve yenisini ekle" sonrası). */
  restart: () => void;
  setValidate: (fn: StepValidate | null) => void;
  /** İleri denetimi bir açıklama döndürdüyse (alanı olmayan seçimler için, ör. "Asansör seçin"). */
  error: string | null;
};
/**
 * İleri denetimi: adımdaki alan adları ve adımın id'si verilir. true geçer; false geçmez (alan hataları alanların
 * altında görünür); metin dönerse geçmez ve metin düğmenin üstünde gösterilir.
 */
export type StepValidate = (names: string[], stepId: string) => Promise<boolean | string> | boolean | string;
const Steps = createContext<StepsCtx | null>(null);
/** Adımlı form etkin mi; değilse null. */
export const useFormSteps = () => useContext(Steps);

export function FormSteps({
  enabled = true,
  validate: validateProp,
  children,
}: {
  enabled?: boolean;
  /** Form sayfanın kendisindeyse (ayrı bileşen değilse) İleri denetimi buradan verilir; yoksa `useStepValidation`. */
  validate?: StepValidate;
  children: ReactNode;
}) {
  const wide = useTabletScreen();
  const [list, setList] = useState<StepInfo[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const register = useCallback((s: StepInfo) => {
    setList((l) =>
      [...l.filter((x) => x.id !== s.id), s].sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)),
    );
    return () => setList((l) => l.filter((x) => x.id !== s.id));
  }, []);
  const cur = current && list.some((s) => s.id === current) ? current : (list[0]?.id ?? null);
  const index = Math.max(0, list.findIndex((s) => s.id === cur));
  const go = useCallback((id: string) => {
    setCurrent(id);
    setError(null);
    requestAnimationFrame(() => {
      const el = top.current;
      if (el && el.getBoundingClientRect().top < 64) el.scrollIntoView({ block: 'start' });
    });
  }, []);
  const validate = useRef<StepValidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const next = useCallback(async () => {
    const step = list[index];
    if (!step) return;
    const names = [...new Set([...step.el.querySelectorAll<HTMLElement>('[name]')].map((el) => el.getAttribute('name') ?? '').filter(Boolean))];
    const check = validateProp ?? validate.current;
    const res = check ? await check(names, step.id) : true;
    const ok = res === true;
    setError(typeof res === 'string' ? res : null);
    if (!ok) {
      const bad = step.el.querySelector<HTMLElement>('[aria-invalid="true"]');
      requestAnimationFrame(() => bad?.focus());
      return;
    }
    const to = list[index + 1];
    if (to) go(to.id);
  }, [list, index, go, validateProp]);
  const back = useCallback(() => {
    const to = list[index - 1];
    if (to) go(to.id);
  }, [list, index, go, validateProp]);
  const restart = useCallback(() => go(list[0]?.id ?? ''), [list, go]);
  const setValidate = useCallback((fn: StepValidate | null) => {
    validate.current = fn;
  }, []);
  const active = enabled && !wide;
  // Telefonun geri tuşu / kenardan çekme (denetim 24.12.2026, ekran-telefon-01): ilk adımdan sonra geri, formdan
  // çıkarmaz; bir önceki adıma döner (yazılanlar durur). İlk adımda geri her zamanki gibi sayfadan çıkar.
  const guardId = useId();
  const indexRef = useRef(index);
  indexRef.current = index;
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (!active) return;
    if (index > 0 && !onGuard(guardId)) pushGuard(guardId);
    // Ekrandaki Geri ile ilk adıma dönüldüyse bekçi adımı da geri alınır (sonraki geri tuşu boşa gitmesin).
    else if (index === 0 && onGuard(guardId)) window.history.back();
  }, [active, index, guardId]);
  useEffect(() => {
    if (!active) return;
    const path = location.pathname;
    const onPop = () => {
      if (location.pathname === path && indexRef.current > 0 && !onGuard(guardId)) backRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Form kapandı (ör. penceredeki düzenleme kaydedildi): bekçi adımı sahipsiz kalır, geri tuşu üstünden atlar.
      retireGuard(guardId);
    };
  }, [active, guardId]);
  const value = active ? { current: cur, index, steps: list.map(({ id, title }) => ({ id, title })), register, go, next, back, restart, setValidate, error } : null;
  return (
    <Steps.Provider value={value}>
      <div
        ref={top}
        className="scroll-mt-20"
        // Son adımdan önce klavyedeki "Git/Enter" kaydetmesin, İleri gibi davransın.
        onSubmitCapture={(e) => {
          if (value && index < list.length - 1) {
            e.preventDefault();
            e.stopPropagation();
            void next();
          }
        }}
      >
        {children}
      </div>
    </Steps.Provider>
  );
}

/**
 * Form bileşeni İleri'de alanlarını denetletmek için çağırır: `useStepValidation((names) => form.trigger(names))`.
 * Adımlı form yoksa bir şey yapmaz.
 */
export function useStepValidation(fn: (names: string[]) => Promise<boolean>) {
  const s = useContext(Steps);
  const setValidate = s?.setValidate;
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    if (!setValidate) return;
    // Adımda alan yoksa her şeyi denetletme (react-hook-form trigger([]) tüm formu denetler).
    setValidate((names) => (names.length ? ref.current(names) : true));
    return () => setValidate(null);
  }, [setValidate]);
}

/** FormSection'ın adım bilgisi: adımlı formda değilse null. */
export function useStepSection(id: string | undefined, title: string, ref: RefObject<HTMLElement | null>) {
  const s = useContext(Steps);
  const register = s?.register;
  useEffect(() => {
    if (!register || !id || !ref.current) return;
    return register({ id, title, el: ref.current });
  }, [register, id, title, ref]);
  if (!s || !id) return null;
  const index = s.steps.findIndex((x) => x.id === id);
  return { visible: s.current === id, index, total: s.steps.length, steps: s.steps, go: s.go, currentIndex: s.index };
}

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

const TABLET = '(min-width: 48rem)';
const subscribeTablet = (cb: () => void) => {
  const m = window.matchMedia(TABLET);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
/** Tablet ya da daha geniş (Tailwind `md`, 768 px) mi? Altı telefondur. Sunucuda ve ilk çizimde telefon varsayılır. */
export function useTabletScreen() {
  return useSyncExternalStore(subscribeTablet, () => window.matchMedia(TABLET).matches, () => false);
}

const DESKTOP = '(min-width: 80rem)';
const subscribeDesktop = (cb: () => void) => {
  const m = window.matchMedia(DESKTOP);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
/** Bilgisayar genişliği (Tailwind `xl`, 1280 px) mi? Altı telefon ve tablettir (bkz. docs/02 §10 üç ekran sınıfı). */
export function useDesktopScreen() {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches, () => false);
}

export function AccordionGroup({ children, defaultOpen = null, mobileOnly = false, compact = false }: { children: ReactNode; defaultOpen?: string | null; mobileOnly?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState<string | null>(defaultOpen);
  const wide = useWideScreen();
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (key) setOpen(key);
  }, []);
  const toggle = useCallback((key: string) => setOpen((cur) => (cur === key ? null : key)), []);
  return <Group.Provider value={{ open, toggle, show: setOpen, off: mobileOnly && wide, compact, separate: mobileOnly && !compact }}>{children}</Group.Provider>;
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
  const open = group?.open === id;
  useScrollOnOpen(ref, open);
  const toggle = useCallback(() => group?.toggle(id), [group, id]);
  if (group?.off) return <div className="empty:hidden">{children}</div>;
  return (
    <Item.Provider value={{ open, toggle, controls: domId, compact: group?.compact, separate: group?.separate }}>
      <div
        ref={ref}
        id={domId}
        data-open={open || undefined}
        className={group?.compact ? COMPACT_CLASS : ITEM_CLASS}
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
  const open = !!id && g?.open === id;
  useScrollOnOpen(ref, open && !g?.off);
  if (!id || !g || g.off) return null;
  return { open, toggle: () => g.toggle(id) };
}

/**
 * Kaydet'e basıldığında hatalı alan kapalı bir bölümdeyse o bölümü açar ve alana odaklanır.
 * `handleSubmit(onValid, reveal)` biçiminde kullanılır; grup yoksa bir şey yapmaz.
 */
export function useRevealInvalid(formRef: RefObject<HTMLFormElement | null>) {
  const g = useContext(Group);
  const steps = useContext(Steps);
  return useCallback(
    (errors: Record<string, unknown>) => {
      const form = formRef.current;
      if (form && steps) {
        // Adımlı formda hatalı alanın adımına dön.
        const names = new Set(Object.keys(errors));
        const target = [...form.querySelectorAll<HTMLElement>('[name]')].find((el) => names.has(el.getAttribute('name') ?? '')) ?? null;
        const key = target?.closest('[data-accordion-section]')?.getAttribute('data-accordion-section');
        if (key) steps.go(key);
        requestAnimationFrame(() => requestAnimationFrame(() => target?.focus()));
        return;
      }
      if (!form || !g || g.off) return;
      const names = new Set(Object.keys(errors));
      const target = [...form.querySelectorAll<HTMLElement>('[name]')].find((el) => names.has(el.getAttribute('name') ?? '')) ?? null;
      const section = (target ?? form.querySelector('[data-accordion-section]'))?.closest('[data-accordion-section]');
      const key = section?.getAttribute('data-accordion-section');
      if (!key) return;
      g.show(key);
      requestAnimationFrame(() => requestAnimationFrame(() => target?.focus()));
    },
    [g, steps, formRef],
  );
}

// Açık kart kapalılardan belli olsun: marka renkli kenar (Cenk 20.12 "açık mı kapalı mı belli değil").
const ITEM_CLASS =
  'min-w-0 empty:hidden scroll-mt-20 [&[data-open]>*]:border-brand/50 [&[data-open]>*]:shadow-sm [&:not([data-open])>*]:transition-colors [&:not([data-open])>*:hover]:border-brand/40 [&:not([data-open])>*>:first-child]:border-b-0 [&:not([data-open])>*>:not(:first-child)]:hidden';

// Ayar listesi: çerçeveyi SettingsList verir, içteki kart çerçevesiz kalır.
const COMPACT_CLASS =
  'min-w-0 empty:hidden scroll-mt-20 [&>*]:rounded-none [&>*]:border-0 [&>*]:bg-transparent [&:not([data-open])>*>:first-child]:border-b-0 [&:not([data-open])>*>:not(:first-child)]:hidden';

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

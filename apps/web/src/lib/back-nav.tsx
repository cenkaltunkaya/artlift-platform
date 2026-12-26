'use client';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { ALL_PAGES } from '@/components/nav';
import { backEntry, installNavStack, navVersion, dropGuard, onGuard, pathOf, pushGuard, recentLinkClick, retireGuard, subscribeNav } from './nav-stack';
import { hubParent } from './sub-pages';

/**
 * Telefonda geri dönüş: sayfanın BackLink'i SABİT üst sayfasını buraya bildirir (doğrudan adresle açılınca kullanılır),
 * üst çubuk onu her zaman görünür "‹ Cariler" düğmesi olarak gösterir (sayfa aşağı kaydırılınca da kaybolmaz).
 * Asıl hedef uygulama içi gezinme yığınından gelir (lib/nav-stack.ts): kullanıcı bu sayfaya nereden geldiyse oraya.
 */
export type BackTarget = { href: string; label: string };
type Ctx = { back: BackTarget | null; setBack: (b: BackTarget | null) => void };
const BackNav = createContext<Ctx | null>(null);

export function BackNavProvider({ children }: { children: ReactNode }) {
  const [own, setBack] = useState<BackTarget | null>(null);
  useEffect(() => installNavStack(), []);
  // BackLink'i olmayan alt sayfalar (Ayarlar > Roller vb.) sabit üst sayfalarını lib/sub-pages.ts'ten alır.
  const pathname = usePathname();
  const tn = useTranslations('nav');
  const auto = useMemo<BackTarget | null>(() => {
    const h = hubParent(pathname);
    return h ? { href: h.href, label: tn(h.key as 'settings') } : null;
  }, [pathname, tn]);
  const back = own ?? auto;
  const value = useMemo(() => ({ back, setBack }), [back]);
  return <BackNav.Provider value={value}>{children}</BackNav.Provider>;
}

export const useBackNav = () => useContext(BackNav);

/** Aynı adresi paylaşan maddelerde ilki sayfanın kendisidir (Asansörler; "QR etiketi yazdır" kısayolu değil). */
const PAGE_KEYS = new Map([...ALL_PAGES].reverse().map((p) => [p.href, p.key]));

/** Geri düğmesinin gerçek hedefi ve etiketi; `go` tıklamada (ve soldan çekmede) hedefe döner. */
export function useBackTarget(fallback: BackTarget | null) {
  const t = useTranslations();
  const router = useRouter();
  useSyncExternalStore(subscribeNav, navVersion, () => 0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const entry = mounted && fallback ? backEntry() : null;

  let href = fallback?.href ?? '/';
  let label = fallback?.label ?? '';
  if (entry) {
    href = entry.url;
    const path = pathOf(entry.url);
    const key = PAGE_KEYS.get(path);
    // Sabit üst sayfaysa sayfanın kendi adı ("Arıza listesi"), menü sayfasıysa menüdeki adı, yoksa o sayfanın başlığı.
    if (fallback && path === pathOf(fallback.href)) label = fallback.label;
    else if (key) label = t(`nav.${key}` as 'nav.dashboard');
    else label = entry.label ?? t('common.back');
  }
  const delta = entry?.delta ?? 0;

  const go = useCallback(() => {
    // Adımlı formda ilerlenmişse (ya da menü/alt pencere açıksa) geri, önce bir adım geri gelir (ekran-telefon-01).
    if (onGuard()) return window.history.back();
    // Tıklama anında yeniden hesaplanır (bu arada süzgeç/sekme değişmiş olabilir).
    const e = backEntry();
    if (e) window.history.go(e.delta);
    else if (fallback) router.replace(fallback.href);
  }, [fallback, router]);

  /** Bağlantı tıklaması: yeni sekmede açma (Ctrl/⌘, orta tık) olağan kalır. */
  const onClick = useCallback(
    (ev: MouseEvent<HTMLAnchorElement>) => {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      go();
    },
    [go],
  );
  return { href, label, delta, go, onClick };
}

/**
 * Açık menü / alt pencere telefonun geri tuşuyla kapanır, sayfa yerinde kalır (denetim 24.12.2026, ekran-telefon-02).
 * Açılınca geçmişe bir bekçi adımı eklenir; geri tuşu onu tüketir ve `close` çağrılır.
 * Dönen `dismiss`: kullanıcı pencereyi kendisi kapattığında (×, dışına dokunma, Esc) çağrılır; bekçi adımını da geri alır.
 * Pencere bir bağlantı/işlem yüzünden kapanıyorsa doğrudan kapatılır (`clean` yoksa ya da bağlantıya tıklandıysa): bekçi adımı geçmişte sahipsiz kalır,
 * sonraki geri tuşu üstünden atlar (lib/nav-stack.ts), böylece sayfa geçişiyle yarışan bir "geri" olmaz.
 * `close` pencereyi kapatmazsa (yazılanlar için "çıkılsın mı?" sorusuna hayır, kaydetme sürüyor, zorunlu pencere) bekçi yeniden konur.
 */
export function useBackClose(open: boolean, close: () => void, { enabled = true, clean = false }: { enabled?: boolean; /** Pencere başka yolla (aç/kapa düğmesi) kapanınca da bekçi adımı geri alınsın; yalnız kapanışı sayfa geçişi başlatmayan pencerelerde. */ clean?: boolean } = {}) {
  const pathname = usePathname();
  const closeRef = useRef(close);
  closeRef.current = close;
  const id = useId();
  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (refused && open && enabled && !onGuard(id)) pushGuard(id);
    // Yalnız geri tuşundan sonra bakılır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refused]);
  useEffect(() => {
    if (!open || !enabled) return;
    if (!onGuard(id)) pushGuard(id);
    const path = location.pathname;
    const onPop = () => {
      // Bekçi tüketildi (geri): kapat. İleri ile bekçiye dönüldüyse ya da sayfa değiştiyse dokunma.
      if (location.pathname !== path || onGuard(id)) return;
      closeRef.current();
      setRefused((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      retireGuard(id);
      // Kısa bir an beklenir: kapanış bir bağlantıya dokunmayla geldiyse (dokunma kapatır, tıklama sonra gelir) sayfa
      // geçişiyle yarışan bir "geri" atılmaz; bekçi adımı geçmişte kalır ve üstünden atlanır.
      if (clean)
        window.setTimeout(() => {
          if (location.pathname === path && !recentLinkClick()) dropGuard(id);
        }, 250);
    };
  }, [open, enabled, pathname, clean, id]);
  return useCallback(() => {
    // `clean` pencerelerde kapanış her yoldan aynıdır: kapat, bekçi adımını yukarıdaki temizlik geri alır.
    if (enabled && !clean && onGuard(id)) window.history.back();
    else close();
  }, [close, enabled, clean, id]);
}

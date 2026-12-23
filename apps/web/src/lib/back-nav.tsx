'use client';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { ALL_PAGES } from '@/components/nav';
import { backEntry, installNavStack, navVersion, pathOf, subscribeNav } from './nav-stack';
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

const PAGE_KEYS = new Map(ALL_PAGES.map((p) => [p.href, p.key]));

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

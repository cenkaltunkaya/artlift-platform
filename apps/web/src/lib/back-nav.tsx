'use client';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Telefonda geri dönüş: sayfanın BackLink'i hedefini buraya bildirir, üst çubuk onu her zaman görünür
 * "‹ Arıza listesi" düğmesi olarak gösterir (sayfa aşağı kaydırılınca da kaybolmaz).
 */
export type BackTarget = { href: string; label: string };
type Ctx = { back: BackTarget | null; setBack: (b: BackTarget | null) => void; previous: string | null };
const BackNav = createContext<Ctx | null>(null);

const STACK_KEY = 'artlift.nav.stack';
const MAX = 30;

function readStack(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(STACK_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const pathOf = (url: string) => url.split('?')[0];

/**
 * Uygulama içinde gezilen sayfaların kısa listesi (sekme kapanınca silinir). Avatardan açılan Profilim gibi menü
 * dışı sayfalarda "‹ Geri" düğmesi gelinen sayfaya döner (Cenk 22.12.2026: "oradan hiçbir yerden geri gidemiyorum").
 */
function useNavStack() {
  const pathname = usePathname();
  const [previous, setPrevious] = useState<string | null>(null);
  useEffect(() => {
    const url = pathname + location.search;
    const stack = readStack();
    if (stack.length >= 2 && pathOf(stack[stack.length - 2]!) === pathname) stack.pop();
    else if (stack.length && pathOf(stack[stack.length - 1]!) === pathname) stack[stack.length - 1] = url;
    else stack.push(url);
    while (stack.length > MAX) stack.shift();
    try {
      sessionStorage.setItem(STACK_KEY, JSON.stringify(stack));
    } catch {
      /* gizli sekme: yalnız bu sayfada bilinir */
    }
    setPrevious(stack.length >= 2 ? stack[stack.length - 2]! : null);
  }, [pathname]);
  return previous;
}

export function BackNavProvider({ children }: { children: ReactNode }) {
  const [back, setBackState] = useState<BackTarget | null>(null);
  const setBack = useCallback((b: BackTarget | null) => setBackState(b), []);
  const previous = useNavStack();
  return <BackNav.Provider value={{ back, setBack, previous }}>{children}</BackNav.Provider>;
}

export const useBackNav = () => useContext(BackNav);

/** Gelinen bir önceki sayfa (uygulama içi); yoksa null (sayfa doğrudan açıldı). */
export const usePreviousPage = () => useContext(BackNav)?.previous ?? null;

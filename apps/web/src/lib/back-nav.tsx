'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';

/**
 * Telefonda geri dönüş: sayfanın BackLink'i hedefini buraya bildirir, üst çubuk onu her zaman görünür
 * "‹ Arıza listesi" düğmesi olarak gösterir (sayfa aşağı kaydırılınca da kaybolmaz).
 */
export type BackTarget = { href: string; label: string };
type Ctx = { back: BackTarget | null; setBack: (b: BackTarget | null) => void };
const BackNav = createContext<Ctx | null>(null);

export function BackNavProvider({ children }: { children: ReactNode }) {
  const [back, setBack] = useState<BackTarget | null>(null);
  return <BackNav.Provider value={{ back, setBack }}>{children}</BackNav.Provider>;
}

export const useBackNav = () => useContext(BackNav);

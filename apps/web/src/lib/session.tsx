'use client';
import { setQueueOwner } from './offline-queue';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isPlatformPermission, type Permission } from '@artlift/shared';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from './api';
import type { Me } from './types';

const Ctx = createContext<Me | null>(null);

export const meQueryKey = ['me'] as const;

export function useMeQuery() {
  return useQuery({ queryKey: meQueryKey, queryFn: () => api<Me>('/me'), staleTime: 60_000, retry: false });
}

export function MeProvider({ me, children }: { me: Me; children: ReactNode }) {
  // Bekleyen işlemler: kuyruğa yazılan kayıt, telefonu o an gerçekten kullanan kişinin adına tutulur.
  setQueueOwner(me.viewAs?.realUser.id ?? me.user.id);
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>;
}

export function useMe(): Me {
  const me = useContext(Ctx);
  if (!me) throw new Error('MeProvider eksik');
  return me;
}

/** Arayüzde göster/gizle içindir; asıl kontrol her zaman sunucudadır. */
export function useCan() {
  const me = useMe();
  // Aşama 15: platform izinleri (yedekler) sahibe kendiliğinden verilmiş sayılmaz; yalnız sunucunun döndürdüğü liste.
  return (p: Permission) => me.permissions.includes(p) || (me.isOwner && !isPlatformPermission(p));
}

export function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: meQueryKey });
}

/** Müşteri tarafı kişi (bina yöneticisi, görevli, sakin): yalnızca portal ekranlarını görür. */
export function useIsCustomer() {
  const me = useMe();
  return me.roles.length > 0 && me.roles.every((r) => r.side === 'CUSTOMER');
}

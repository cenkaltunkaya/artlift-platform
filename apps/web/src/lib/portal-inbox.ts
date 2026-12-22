'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useCan, useIsCustomer } from '@/lib/session';

export type PortalInboxSummary = { announcements: number; conversations: number; total: number };

/** 22.12.2026: müşterinin Mesajlar rozeti (okunmamış duyuru + yanıtı okunmamış konuşma). Yalnız müşteri tarafında sorulur. */
export function usePortalInboxCount(): number {
  const isCustomer = useIsCustomer();
  const can = useCan();
  const q = useQuery({
    queryKey: ['portal', 'inbox'],
    queryFn: () => api<PortalInboxSummary>('/portal/inbox'),
    enabled: isCustomer && can('portal.read'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return q.data?.total ?? 0;
}

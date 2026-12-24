import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApp } from '../app-state';
import { setAppBadge } from '../push/push';

/**
 * mobil-16 — okunmamış bildirim sayısı: Bildirimler sekmesindeki rozet ve uygulama simgesindeki sayı buradan gelir.
 * Anahtar `['notifications', …]` ile başlar: bir bildirim okununca (liste yenilenince) bu da yenilenir ve simgedeki sayı
 * hemen düşer (eskiden bir sonraki bildirime kadar aynı kalıyordu).
 */
export function useUnreadNotifications(): number {
  const { services, session, online } = useApp();
  const q = useQuery({
    queryKey: ['notifications', 'unread'],
    enabled: session.status === 'signedIn' && online,
    refetchInterval: 60_000,
    queryFn: async () => (await services.api.get<{ unread: number }>('/notifications?limit=1')).unread,
  });
  const unread = q.data;
  useEffect(() => {
    if (typeof unread === 'number') void setAppBadge(unread);
  }, [unread]);
  return unread ?? 0;
}

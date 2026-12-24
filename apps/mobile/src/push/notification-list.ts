/**
 * 24.12.2026 denetim (mobil-16) — bildirim listesi ve okunmamış sayısı (saf yardımcılar).
 * Sunucu sayfalıdır (`GET /notifications?cursor=&limit=`, en çok 50); uygulama aşağı indikçe devamını ister.
 */
export type NotificationPage<T extends { id: string }> = { items: T[]; nextCursor?: string | null; unread: number };

export const NOTIFICATION_PAGE_SIZE = 30;

export const notificationsPath = (cursor?: string | null) => `/notifications?limit=${NOTIFICATION_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

/** Sayfaları tek listeye çevirir; araya yeni bildirim girdiği için iki sayfada görünen kayıt bir kez gösterilir. */
export function flattenPages<T extends { id: string }>(pages: NotificationPage<T>[] | undefined): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of pages ?? [])
    for (const n of p.items) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
    }
  return out;
}

/** Okunmamış sayısı en güncel (ilk) sayfadan okunur. */
export const unreadOf = (pages: NotificationPage<{ id: string }>[] | undefined): number => Math.max(0, pages?.[0]?.unread ?? 0);

/** Sekme rozeti: 0 ise rozet yok; 99'dan büyükse "99+". */
export function tabBadge(unread: number | null | undefined): string | number | undefined {
  if (!unread || unread <= 0) return undefined;
  return unread > 99 ? '99+' : unread;
}

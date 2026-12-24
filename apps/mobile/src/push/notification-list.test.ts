import { describe, expect, it } from 'vitest';
import { flattenPages, notificationsPath, tabBadge, unreadOf } from './notification-list';

describe('bildirim listesi (mobil-16)', () => {
  it('sayfalar sırayla birleşir; iki sayfada görünen bildirim bir kez gösterilir', () => {
    const pages = [
      { items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b', unread: 3 },
      { items: [{ id: 'b' }, { id: 'c' }], nextCursor: null, unread: 9 },
    ];
    expect(flattenPages(pages).map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(flattenPages(undefined)).toEqual([]);
  });
  it('okunmamış sayısı en güncel sayfadan gelir', () => {
    expect(unreadOf([{ items: [], unread: 3 }, { items: [], unread: 9 }])).toBe(3);
    expect(unreadOf(undefined)).toBe(0);
  });
  it('sekme rozeti: sıfırda yok, büyük sayıda 99+', () => {
    expect(tabBadge(0)).toBeUndefined();
    expect(tabBadge(null)).toBeUndefined();
    expect(tabBadge(4)).toBe(4);
    expect(tabBadge(120)).toBe('99+');
  });
  it('devam sayfası sunucudan imleçle istenir', () => {
    expect(notificationsPath()).toBe('/notifications?limit=30');
    expect(notificationsPath('019b-x')).toBe('/notifications?limit=30&cursor=019b-x');
  });
});

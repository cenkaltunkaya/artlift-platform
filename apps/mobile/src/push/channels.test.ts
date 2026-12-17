import { ANDROID_CHANNELS, androidChannelFor, notificationCategory } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import { appRouteForUrl, CHANNEL_SPECS } from './channels';

describe('Android kanalları', () => {
  it('her kanal kurulur ve kategori eşlemesi sunucuyla aynı', () => {
    expect(CHANNEL_SPECS.map((c) => c.id)).toEqual([...ANDROID_CHANNELS]);
    for (const c of CHANNEL_SPECS) expect(androidChannelFor(c.category)).toBe(c.id);
  });
  it('mahsur kalma acil kanala gider ve yalnız o kanal rahatsız etme modunu aşar', () => {
    const ch = androidChannelFor(notificationCategory('fault.trapped'));
    expect(ch).toBe('urgent_faults');
    expect(CHANNEL_SPECS.filter((c) => c.bypassDnd).map((c) => c.id)).toEqual(['urgent_faults']);
  });
});

describe('bildirim adresi → uygulama ekranı', () => {
  const id = '0193e3b2-1111-7aaa-8bbb-123456789abc';
  it('saha ve ofis adresleri uygulama içinde açılır', () => {
    expect(appRouteForUrl(`/field/faults/${id}`, 'field')).toBe(`/field/faults/${id}`);
    expect(appRouteForUrl(`https://panel.artlift.com.tr/faults/${id}`, 'office')).toBe(`/office/faults/${id}`);
    expect(appRouteForUrl(`/faults/${id}`, 'field')).toBe(`/field/faults/${id}`);
    expect(appRouteForUrl(`/part-requests/${id}`, 'office')).toBe(`/office/part-requests/${id}`);
  });
  it('karşılığı olmayan adres web\'de açılır (null)', () => {
    expect(appRouteForUrl('/reports/finance', 'office')).toBeNull();
    expect(appRouteForUrl(`/part-requests/${id}`, 'field')).toBeNull();
  });
});

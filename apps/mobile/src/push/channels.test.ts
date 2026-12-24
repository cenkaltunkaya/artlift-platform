import { ANDROID_CHANNELS, androidChannelFor, notificationCategory } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import { appRouteForUrl, CHANNEL_SPECS, notificationTarget } from './channels';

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

describe('zil bildirimi → açılacak yer', () => {
  const id = '0193e3b2-1111-7aaa-8bbb-123456789abc';
  const none = () => false;
  it('müşteri arıza bildirimi teknisyen ekranına değil portal ana sayfasına gider', () => {
    const n = { type: 'portal.fault_closed', data: { url: `/portal/faults/${id}`, faultId: id, number: 'AR-2026-0049' } };
    expect(notificationTarget(n, 'portal', none)).toEqual({ app: '/portal' });
    expect(notificationTarget({ type: 'portal.fault_received', data: { faultId: id } }, 'portal', none)).toEqual({ app: '/portal' });
  });
  it('müşteri parça/teklif onayı firma teklif sayfasına değil portal teklif sayfasına (web) gider', () => {
    const n = { type: 'portal.parts_approval_needed', data: { url: `/portal/quotes/${id}`, quoteId: id } };
    // mobil-18 (24.12.2026): teklif onayı artık uygulamada.
    expect(notificationTarget(n, 'portal', none)).toEqual({ app: `/portal/quotes/${id}` });
  });
  it('müşteri kayıt onayı portal onay sayfasına, asansör bildirimi uygulamadaki asansör ekranına gider', () => {
    expect(notificationTarget({ type: 'portal.pending', data: {} }, 'portal', none)).toEqual({ app: '/portal/approvals' });
    expect(notificationTarget({ type: 'portal.label_due', data: { url: `/portal/elevators/${id}` } }, 'portal', none)).toEqual({ app: `/portal/elevators/${id}` });
  });
  it('ödeme hatırlatması ve makbuz uygulamadaki Hesabım ekranını açar (22.12.2026)', () => {
    expect(notificationTarget({ type: 'portal.payment_reminder', data: { url: '/portal/account', customerId: id } }, 'portal', none)).toEqual({ app: '/portal/account' });
    expect(notificationTarget({ type: 'portal.payment_receipt', data: { url: '/portal/account' } }, 'portal', none)).toEqual({ app: '/portal/account' });
    expect(appRouteForUrl('https://panel.artlift.com.tr/portal/account', 'portal')).toBe('/portal/account');
  });
  it('duyuru bildirimi uygulamadaki Mesajlar sekmesini açar, duyuru vurgulanır (22.12.2026)', () => {
    expect(notificationTarget({ type: 'portal.announcement_critical', data: { url: `/portal/messages?announcement=${id}`, announcementId: id } }, 'portal', none)).toEqual({ app: `/portal/messages?announcement=${id}` });
    // Konuşma yanıtı → konuşma ekranı (22.12.2026).
    expect(notificationTarget({ type: 'portal.message_reply', data: { url: `/portal/messages?conversation=${id}`, conversationId: id } }, 'portal', none)).toEqual({ app: `/portal/messages/${id}` });
  });
  it('müşteri tarafında başka tarafın adresi açılmaz', () => {
    expect(appRouteForUrl(`/field/faults/${id}`, 'portal')).toBe('/portal');
    expect(appRouteForUrl(`/portal/faults/${id}`, 'portal')).toBe('/portal');
    expect(appRouteForUrl(`/field/faults/${id}`, 'office')).toBeNull();
  });
  it('teknisyen ve ofis kuralları değişmez', () => {
    expect(notificationTarget({ type: 'fault.assigned', data: { faultId: id } }, 'field', (p) => p === 'fault.read')).toEqual({ app: `/field/faults/${id}` });
    expect(notificationTarget({ type: 'fault.part_request', data: { partRequestId: id, faultId: id } }, 'office', (p) => p === 'quote.create')).toEqual({ app: `/office/part-requests/${id}` });
    expect(notificationTarget({ type: 'quote.approved', data: { quoteId: id } }, 'office', () => true)).toEqual({ web: `/quotes/${id}` });
  });
});

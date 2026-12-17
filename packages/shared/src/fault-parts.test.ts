import { describe, expect, it } from 'vitest';
import {
  addMonths,
  createPartRequestSchema,
  faultStatsRange,
  faultStatsSchema,
  isUrgentNotification,
  notificationCategory,
  quoteDecisionSchema,
} from './index.js';

const UUID = '01939f2a-0000-7000-8000-000000000001';

describe('Ek istekler 1: acil parça talebi şemaları', () => {
  it('zorunlu olan yalnızca en az bir parça; not ve fotoğraf isteğe bağlı; fiyat alanı kabul edilmez', () => {
    expect(createPartRequestSchema.safeParse({ clientId: UUID, lines: [] }).success).toBe(false);
    const ok = createPartRequestSchema.parse({
      clientId: UUID,
      lines: [{ name: 'Kapı dedektörü', quantity: '1', unitPrice: '999' }],
    });
    expect(ok).toEqual({ clientId: UUID, note: '', lines: [{ name: 'Kapı dedektörü', quantity: 1 }] });
    expect(createPartRequestSchema.safeParse({ lines: [{ name: 'X', quantity: 1 }] }).success).toBe(false);
  });

  it('telefon/yüz yüze kararda onay verenin adı ve sıfatı zorunlu; diğer yollarda değil', () => {
    const phone = quoteDecisionSchema.safeParse({ decision: 'APPROVED', channel: 'PHONE' });
    expect(phone.success).toBe(false);
    expect(phone.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['byName', 'errors.decision_by_name_required'],
      ['byRole', 'errors.decision_by_role_required'],
    ]);
    expect(
      quoteDecisionSchema.safeParse({
        decision: 'REJECTED',
        channel: 'IN_PERSON',
        byName: 'Mehmet Yılmaz',
        byRole: 'CARETAKER',
      }).success,
    ).toBe(true);
    expect(quoteDecisionSchema.safeParse({ decision: 'APPROVED', channel: 'EMAIL' }).success).toBe(true);
    expect(
      quoteDecisionSchema.parse({
        decision: 'APPROVED',
        channel: 'PHONE',
        byName: 'Ayşe',
        byRole: 'OTHER',
        phone: '0532 999 88 12',
      }).phone,
    ).toBe('+905329998812');
  });

  it('acil parça bildirimleri kapatılamaz kategoride ve sesli; ret bildirimi kişinin işi', () => {
    for (const t of ['fault.parts_requested', 'fault.parts_request_escalated', 'fault.parts_approved']) {
      expect(notificationCategory(t)).toBe('URGENT_FAULTS');
      expect(isUrgentNotification(t)).toBe(true);
    }
    expect(notificationCategory('fault.parts_rejected')).toBe('MY_WORK');
    expect(isUrgentNotification('fault.parts_rejected')).toBe(false);
    expect(notificationCategory('fault.parts_customer_silent')).toBe('OFFICE_ALERTS');
  });
});

describe('Ek istekler 1: en çok arıza dönemi', () => {
  it('varsayılan son 3 ay; özel dönemde başlangıç ve bitiş zorunlu, ters aralık hatalı', () => {
    expect(faultStatsSchema.parse({})).toMatchObject({
      period: '3m',
      groupBy: 'elevator',
      sort: 'total',
      hideZero: false,
      offset: 0,
      limit: 100,
    });
    expect(
      faultStatsSchema.safeParse({ period: 'custom', from: '2026-02-01', to: '2026-01-01' }).success,
    ).toBe(false);
    expect(faultStatsSchema.safeParse({ period: 'custom', from: '2026-01-01' }).success).toBe(false);
    expect(faultStatsSchema.parse({ trappedOnly: 'true', includeArchived: 'false' })).toMatchObject({
      trappedOnly: true,
      includeArchived: false,
    });
    expect(faultStatsRange('3m', '2026-05-31')).toEqual({ from: '2026-03-01', to: '2026-05-31' });
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
  });
});

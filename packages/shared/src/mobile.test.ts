import { describe, expect, it } from 'vitest';
import {
  acceptLocation,
  androidChannelFor,
  classifyOutboxResponse,
  compareVersions,
  isOutdatedApp,
  isWipeReason,
  notificationCategory,
  NOTIFICATION_CATEGORY_KEYS,
  outboxReminderDue,
  outboxRetryDelayMs,
  fieldUnprocessedSchema,
  mobileDeviceSchema,
  ALL_PERMISSIONS,
  SYSTEM_ROLE_TEMPLATES,
} from './index.js';

describe('Aşama 14 — gönderim kuyruğu yanıt sınıflandırması', () => {
  it('2xx gönderildi, ağ hatası/408/429/5xx tekrar', () => {
    expect(classifyOutboxResponse({ status: 200 })).toBe('SENT');
    expect(classifyOutboxResponse({ status: 201 })).toBe('SENT');
    expect(classifyOutboxResponse({ status: null })).toBe('RETRY');
    expect(classifyOutboxResponse({})).toBe('RETRY');
    for (const s of [408, 429, 500, 502, 503]) expect(classifyOutboxResponse({ status: s })).toBe('RETRY');
  });
  it('401 yenileme, SESSION_WIPE silme', () => {
    expect(classifyOutboxResponse({ status: 401, code: 'UNAUTHORIZED' })).toBe('REFRESH');
    expect(classifyOutboxResponse({ status: 401, code: 'SESSION_WIPE' })).toBe('WIPE');
  });
  it('400/403/404/409/410/422 işlenemedi', () => {
    for (const s of [400, 403, 404, 409, 410, 422])
      expect(classifyOutboxResponse({ status: s })).toBe('UNPROCESSED');
  });
  it('tekrar aralığı 30 sn ile başlar, 15 dakikayı geçmez', () => {
    expect(outboxRetryDelayMs(1)).toBe(30_000);
    expect(outboxRetryDelayMs(2)).toBe(60_000);
    expect(outboxRetryDelayMs(50)).toBe(15 * 60_000);
  });
  it('12 saat hatırlatması', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    expect(outboxReminderDue(null, now)).toBe(false);
    expect(outboxReminderDue(new Date('2026-12-18T01:00:00Z'), now)).toBe(false);
    expect(outboxReminderDue(new Date('2026-12-17T23:59:00Z'), now)).toBe(true);
  });
});

describe('Aşama 14 — önceki konum tazeliği (son 10 dakika)', () => {
  const at = new Date('2026-12-18T10:00:00Z');
  const base = { latitude: 40.19, longitude: 29.06, accuracy: 12 };
  it('canlı konum olduğu gibi kabul', () => {
    expect(acceptLocation(base, at)).toMatchObject({ source: 'LIVE', latitude: 40.19 });
    expect(acceptLocation(null, at)).toBeNull();
  });
  it('6 dk önceki önceki konum kabul, 11 dk önceki yok sayılır', () => {
    expect(
      acceptLocation({ ...base, source: 'PREVIOUS', capturedAt: '2026-12-18T09:54:00Z' }, at),
    ).toMatchObject({ source: 'PREVIOUS' });
    expect(
      acceptLocation({ ...base, source: 'PREVIOUS', capturedAt: '2026-12-18T09:49:00Z' }, at),
    ).toBeNull();
  });
  it('zamansız önceki konum yok sayılır', () => {
    expect(acceptLocation({ ...base, source: 'PREVIOUS' }, at)).toBeNull();
  });
});

describe('Aşama 14 — sürüm, kanal, izin', () => {
  it('sürüm karşılaştırma', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
    expect(isOutdatedApp('1.0.0', '1.1.0')).toBe(true);
    expect(isOutdatedApp('1.1.0', '1.1.0')).toBe(false);
    expect(isOutdatedApp(undefined, '1.0.0')).toBe(true);
    expect(isOutdatedApp('abc', '1.0.0')).toBe(true);
  });
  it('kategori → Android kanalı birebir', () => {
    expect(androidChannelFor(notificationCategory('fault.trapped'))).toBe('urgent_faults');
    expect(androidChannelFor(notificationCategory('fault.new'))).toBe('new_faults');
    expect(androidChannelFor(notificationCategory('workorder.assigned'))).toBe('my_work');
    expect(androidChannelFor(notificationCategory('stock.negative'))).toBe('office_alerts');
    expect(androidChannelFor(notificationCategory('portal.quote_sent'))).toBe('customer_updates');
    expect(androidChannelFor(notificationCategory('portal.fault_on_the_way'))).toBe('customer_urgent');
    for (const c of NOTIFICATION_CATEGORY_KEYS) expect(androidChannelFor(c)).toBeTruthy();
  });
  it('silme sinyali yalnız yönetici/arşiv/hesap silmede', () => {
    expect(isWipeReason('ADMIN')).toBe(true);
    expect(isWipeReason('USER_ARCHIVED')).toBe(true);
    expect(isWipeReason('ACCOUNT_DELETED')).toBe(true);
    expect(isWipeReason('PASSWORD_CHANGE')).toBe(false);
    expect(isWipeReason(null)).toBe(false);
  });
  it('field.unprocessed izni ofis rolünde, teknisyende yok', () => {
    expect(ALL_PERMISSIONS).toContain('field.unprocessed');
    const office = SYSTEM_ROLE_TEMPLATES.find((r) => r.key === 'office')!;
    const tech = SYSTEM_ROLE_TEMPLATES.find((r) => r.key === 'technician')!;
    expect(office.permissions).toContain('field.unprocessed');
    expect(tech.permissions).not.toContain('field.unprocessed');
  });
  it('şemalar: yol ve sürüm biçimi', () => {
    expect(
      fieldUnprocessedSchema.safeParse({
        clientId: '0193f6a0-0000-7000-8000-000000000001',
        action: 'MAINTENANCE_COMPLETE',
        method: 'POST',
        path: '/maintenance/x/complete',
        errorStatus: 409,
        occurredAt: '2026-12-18T10:00:00+03:00',
      }).success,
    ).toBe(true);
    expect(
      fieldUnprocessedSchema.safeParse({
        clientId: '0193f6a0-0000-7000-8000-000000000001',
        action: 'MAINTENANCE_COMPLETE',
        method: 'POST',
        path: 'http://x',
        errorStatus: 409,
        occurredAt: '2026-12-18T10:00:00+03:00',
      }).success,
    ).toBe(false);
    expect(
      mobileDeviceSchema.safeParse({ platform: 'IOS', appVersion: '1.0.0', pushStatus: 'GRANTED' }).success,
    ).toBe(true);
    expect(
      mobileDeviceSchema.safeParse({ platform: 'IOS', appVersion: 'v1', pushStatus: 'GRANTED' }).success,
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  isAllowedPushEndpoint,
  pushSubscriptionSchema,
  DEFAULT_MESSAGING_SETTINGS,
  EDITABLE_MESSAGE_KINDS,
  isOptionalKind,
  messageKindEnabledSchema,
  OPTIONAL_MESSAGE_KINDS,
  fillTemplate,
  inQuietHours,
  isUrgentNotification,
  messagingSettingsSchema,
  minutesUntilQuietEnd,
  notificationCategory,
  smsLength,
  templateVars,
  toGsm,
  validateTemplate,
} from './messaging.js';

describe('SMS uzunluğu', () => {
  it('Türkçe harfler düz harfe çevrilir; 160 karakter tek SMS, 161 iki SMS', () => {
    expect(toGsm('Şükrü Çağlayan İğdır')).toBe('Sukru Caglayan Igdir');
    expect(smsLength('ç'.repeat(160))).toMatchObject({ encoding: 'GSM', chars: 160, segments: 1, singleLimit: 160 });
    expect(smsLength('a'.repeat(161)).segments).toBe(2);
    expect(smsLength('a'.repeat(306)).segments).toBe(2);
    expect(smsLength('a'.repeat(307)).segments).toBe(3);
    expect(smsLength('').segments).toBe(0);
  });

  it('GSM uzantı karakterleri iki sayılır; Latin dışı harf Unicode (70/67)', () => {
    expect(smsLength('€{}').chars).toBe(6);
    expect(smsLength('رمز')).toMatchObject({ encoding: 'UNICODE', segments: 1, singleLimit: 70 });
    expect(smsLength('ر'.repeat(71)).segments).toBe(2);
  });
});

describe('Mesaj metni (şablon)', () => {
  it('değişkenler doldurulur; boş değer yazılmaz', () => {
    expect(templateVars('{company}: {link} {link}')).toEqual(['company', 'link']);
    expect(fillTemplate('{company}: {number} {link}', { company: 'Artlift', number: 7, link: null })).toBe('Artlift: 7 ');
  });

  it('bağlantı silinemez, bilinmeyen değişken ve yarım parantez reddedilir', () => {
    expect(validateTemplate('QUOTE_SENT', 'SMS', { body: '{company} {link}' })).toEqual([]);
    expect(validateTemplate('QUOTE_SENT', 'SMS', { body: '{company}' })).toEqual([{ code: 'MISSING_REQUIRED_VARIABLE', field: 'body', variable: 'link' }]);
    expect(validateTemplate('QUOTE_SENT', 'SMS', { body: '{maliyet} {link}' })).toEqual([{ code: 'UNKNOWN_VARIABLE', field: 'body', variable: 'maliyet' }]);
    expect(validateTemplate('QUOTE_SENT', 'SMS', { body: '{link} {comp' })).toEqual([{ code: 'BROKEN_BRACES', field: 'body' }]);
    expect(validateTemplate('QUOTE_SENT', 'EMAIL', { subject: '{tutar}', body: '{link}' })).toEqual([{ code: 'UNKNOWN_VARIABLE', field: 'subject', variable: 'tutar' }]);
  });

  it('personel/kişisel mesajlar düzenlenemez; düzenlenebilenler yalnız müşteri mesajları', () => {
    expect(validateTemplate('FAULT_TRAPPED', 'SMS', { body: 'x' })).toEqual([{ code: 'NOT_EDITABLE' }]);
    expect(validateTemplate('PASSWORD_RESET', 'SMS', { body: 'x' })).toEqual([{ code: 'NOT_EDITABLE' }]);
    expect(EDITABLE_MESSAGE_KINDS).toContain('MAINTENANCE_UNSIGNED');
    expect(EDITABLE_MESSAGE_KINDS).not.toContain('FAULT_TRAPPED');
  });
  it('kapatılabilir tür yalnız ofisin açtığı arızanın "arızanız alındı" SMS\'i; metni 1 SMS, iç bilgi değişkeni yok', () => {
    expect(OPTIONAL_MESSAGE_KINDS).toEqual(['FAULT_OFFICE_RECEIVED']);
    expect(isOptionalKind('FAULT_OFFICE_RECEIVED')).toBe(true);
    expect(isOptionalKind('QUOTE_SENT')).toBe(false);
    expect(isOptionalKind('YOK')).toBe(false);
    expect(EDITABLE_MESSAGE_KINDS).toContain('FAULT_OFFICE_RECEIVED');
    expect(validateTemplate('FAULT_OFFICE_RECEIVED', 'SMS', { body: '{company}: {building} {elevator} ({number})' })).toEqual([]);
    expect(validateTemplate('FAULT_OFFICE_RECEIVED', 'SMS', { body: '{link}' })).toEqual([{ code: 'UNKNOWN_VARIABLE', field: 'body', variable: 'link' }]);
    expect(validateTemplate('FAULT_OFFICE_RECEIVED', 'EMAIL', { body: '{company}' })).toEqual([{ code: 'CHANNEL_NOT_SUPPORTED' }]);
    expect(messageKindEnabledSchema.safeParse({ enabled: 'evet' }).success).toBe(false);
  });
});

describe('Sessiz saat', () => {
  const q = { enabled: true, start: '21:00', end: '08:30' };
  it('gece yarısını aşan aralık; 23:40 → sabah 08:30\'a 530 dakika', () => {
    expect(inQuietHours(23 * 60 + 40, q)).toBe(true);
    expect(minutesUntilQuietEnd(23 * 60 + 40, q)).toBe(530);
    expect(inQuietHours(7 * 60, q)).toBe(true);
    expect(inQuietHours(8 * 60 + 30, q)).toBe(false);
    expect(inQuietHours(12 * 60, q)).toBe(false);
    expect(minutesUntilQuietEnd(12 * 60, q)).toBe(0);
    expect(inQuietHours(23 * 60, { ...q, enabled: false })).toBe(false);
  });

  it('varsayılan ayarlar: sessiz saat açık 21:00–08:30, uyarı modu, mahsur SMS 10 dk, WhatsApp kapalı', () => {
    expect(DEFAULT_MESSAGING_SETTINGS).toMatchObject({ quietHours: q, smsLimitAction: 'WARN', smsMonthlyLimit: null, trappedSmsInHoursMinutes: 10, whatsappEnabled: false });
    expect(messagingSettingsSchema.safeParse({ quietHours: { ...q, start: '24:00' } }).success).toBe(false);
    expect(messagingSettingsSchema.safeParse({ smsMonthlyLimit: 0 }).success).toBe(false);
  });
});

describe('Bildirim kategorileri', () => {
  it('mahsur/atanma acil kategoride; diğerleri ofis uyarısı', () => {
    expect(notificationCategory('fault.trapped')).toBe('URGENT_FAULTS');
    expect(notificationCategory('fault.new')).toBe('NEW_FAULTS');
    expect(notificationCategory('workorder.assigned')).toBe('MY_WORK');
    expect(notificationCategory('stock.negative')).toBe('OFFICE_ALERTS');
    expect(isUrgentNotification('fault.trapped')).toBe(true);
    expect(isUrgentNotification('fault.new')).toBe(false);
  });
});

describe('anlık bildirim adresi izin listesi (SSRF koruması, 22.12.2026)', () => {
  it('tarayıcı bildirim servislerini kabul eder', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/QX', 'https://wns2-par02p.notify.windows.com/w/?token=1']) {
      expect(isAllowedPushEndpoint(ok)).toBe(true);
    }
  });
  it('iç ağ, http, başka port ve benzer adları reddeder', () => {
    for (const bad of ['http://fcm.googleapis.com/x', 'https://169.254.169.254/latest/meta-data', 'http://postgres:5432/', 'https://api:4000/api/v1/health', 'https://fcm.googleapis.com.kotu.site/x', 'https://kotufcm.googleapis.com.evil/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'bozuk']) {
      expect(isAllowedPushEndpoint(bad)).toBe(false);
    }
    expect(pushSubscriptionSchema.safeParse({ endpoint: 'http://127.0.0.1:4000/', keys: { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' } }).success).toBe(false);
  });
});

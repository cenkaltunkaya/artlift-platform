import { describe, expect, it } from 'vitest';
import { emailHtml, emailText, unsubscribeToken, verifyUnsubscribeToken } from './email-html.js';
import { BrevoEmailProvider, FakeEmailProvider } from './providers.js';
import { defaultTemplate, formatIcu } from './texts.js';
import { disabledKindsOf } from './outbox.js';
import { fillTemplate, smsLength } from '@artlift/shared';

describe('E-posta HTML', () => {
  it('kullanıcı metni kaçışlanır, bağlantılar tıklanır; düz metin sürümü de var', () => {
    const html = emailHtml({ body: 'Bina <script>alert(1)</script>\nForm: https://x.test/f/abc', company: 'A & B', color: '#3E6CBD', footer: 'Alt', unsubscribe: { text: 'Çık', url: 'https://x.test/u/1' } });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<a href="https://x.test/f/abc"');
    expect(html).toContain('A &amp; B');
    expect(emailText({ body: 'Merhaba', footer: 'Alt', unsubscribe: { text: 'Çık', url: 'https://x.test/u/1' } })).toBe('Merhaba\n\n--\n\nAlt\n\nÇık: https://x.test/u/1');
  });

  it('abonelikten çıkış anahtarı imzalı: değiştirilen veya başka firmadaki anahtar geçersiz', () => {
    const t = unsubscribeToken('gizli-anahtar', 'tenant-1', 'Yonetici@Example.com');
    expect(verifyUnsubscribeToken('gizli-anahtar', 'tenant-1', t)).toBe('yonetici@example.com');
    expect(verifyUnsubscribeToken('gizli-anahtar', 'tenant-2', t)).toBeNull();
    expect(verifyUnsubscribeToken('baska-anahtar', 'tenant-1', t)).toBeNull();
    const forged = `${Buffer.from('baskasi@example.com').toString('base64url')}.${t.split('.')[1]}`;
    expect(verifyUnsubscribeToken('gizli-anahtar', 'tenant-1', forged)).toBeNull();
    expect(verifyUnsubscribeToken('gizli-anahtar', 'tenant-1', 'bozuk')).toBeNull();
  });
});

describe('Metinler', () => {
  it('ICU alt kümesi: değişken ve çoğul', () => {
    const t = '{count, plural, =0 {kayıt yok} one {# kayıt} other {# kayıt}} — {name}';
    expect(formatIcu(t, { count: 0, name: 'A' })).toBe('kayıt yok — A');
    expect(formatIcu(t, { count: 3, name: 'A' })).toBe('3 kayıt — A');
    expect(formatIcu('{n, plural, one {# item} other {# items}}', { n: 1 }, 'en')).toBe('1 item');
    expect(formatIcu('{n, plural, one {# item} other {# items}}', { n: 2 }, 'en')).toBe('2 items');
  });

  it('varsayılan metinler çeviri dosyasından; bağlantılı müşteri mesajlarında {link} var', () => {
    const tr = defaultTemplate('MAINTENANCE_UNSIGNED', 'SMS', 'tr')!;
    expect(tr.body).toContain('{link}');
    const en = defaultTemplate('QUOTE_SENT', 'EMAIL', 'en')!;
    expect(en.subject).toBeTruthy();
    expect(en.body).toContain('{link}');
  });
});

describe('E-posta sağlayıcıları', () => {
  it('Brevo geri bildirimi: kalıcı hata/şikâyet/teslim eşlenir, tanınmayan olay atlanır', () => {
    const events = new BrevoEmailProvider('k').parseEvents([
      { event: 'hard_bounce', email: 'a@x.test', 'message-id': '<abc@brevo>', reason: '550' },
      { event: 'delivered', email: 'b@x.test', 'message-id': '<d@brevo>' },
      { event: 'spam', email: 'c@x.test' },
      { event: 'opened', email: 'd@x.test' },
      { foo: 1 },
    ]);
    expect(events).toEqual([
      { email: 'a@x.test', type: 'BOUNCE', messageId: 'abc@brevo', detail: '550' },
      { email: 'b@x.test', type: 'DELIVERED', messageId: 'd@brevo', detail: undefined },
      { email: 'c@x.test', type: 'COMPLAINT', messageId: undefined, detail: undefined },
    ]);
    expect(new BrevoEmailProvider('k').parseEvents({ event: 'blocked', email: 'e@x.test' })[0]!.type).toBe('BOUNCE');
  });

  it('sahte sağlayıcı: geçici hata tekrar denenebilir, kalıcı hata denenmez', async () => {
    const p = new FakeEmailProvider();
    p.failNext.push('transient', 'permanent');
    const m = { to: 'a@x.test', from: { name: 'A', address: 'b@x.test' }, subject: 's', text: 't', html: 'h', attachments: [], headers: {} };
    await expect(p.send(m as never)).rejects.toMatchObject({ permanent: false });
    await expect(p.send(m as never)).rejects.toMatchObject({ permanent: true });
    expect((await p.send(m as never)).id).toBe('fake-email-1');
    expect(p.outbox).toHaveLength(1);
  });
});

describe('Ofisin açtığı arızada "arızanız alındı" SMS\'i (18.12.2026)', () => {
  it('varsayılan metin tr/en var ve örnek bilgilerle tek SMS tutar', () => {
    for (const l of ['tr', 'en']) {
      const t = defaultTemplate('FAULT_OFFICE_RECEIVED', 'SMS', l)!;
      expect(t.body).toContain('{number}');
      const text = fillTemplate(t.body, { company: 'Artlift Asansör', building: 'Yıldız Apartmanı', elevator: 'A Blok', number: 'AR-2026-0123' });
      expect(smsLength(text).segments).toBe(1);
    }
  });

  it('firma ayarından kapalı türler: yalnız kapatılabilir türler okunur', () => {
    expect(disabledKindsOf({ messageKinds: { disabled: ['FAULT_OFFICE_RECEIVED', 'QUOTE_SENT', 'YOK', 3] } })).toEqual(['FAULT_OFFICE_RECEIVED']);
    expect(disabledKindsOf({})).toEqual([]);
    expect(disabledKindsOf(null)).toEqual([]);
    expect(disabledKindsOf({ messageKinds: { disabled: 'FAULT_OFFICE_RECEIVED' } })).toEqual([]);
  });
});

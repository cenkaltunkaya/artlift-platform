import { z } from 'zod';
import { passwordSchema, phoneSchema } from './schemas.js';
import { parseUrl, type ParsedUrl } from './url.js';

/**
 * Aşama 11 — bildirim kanalları (SMS, e-posta, anlık bildirim, WhatsApp altyapısı).
 * Sunucu ve web aynı kuralları kullanır: SMS karakter/parça sayısı, mesaj metni değişkenleri ve doğrulaması,
 * firma mesaj ayarları, kişisel bildirim tercihleri. Metinlerin varsayılanları çeviri dosyasındadır
 * (`messageTemplates.sms.<TÜR>`, `messageTemplates.email.<TÜR>.subject|body`).
 */

/** APP (Aşama 14): mobil uygulama bildirimi (Expo); `to` alanı `mobile_device.id`. */
export const MESSAGE_CHANNELS = ['PUSH', 'SMS', 'EMAIL', 'WHATSAPP', 'APP'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** Sırada → Gönderiliyor → Gönderildi → Ulaştı / Ulaşmadı; ayrıca Atlandı, Hata, İptal. */
export const MESSAGE_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'UNDELIVERED', 'SKIPPED', 'FAILED', 'CANCELLED'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** Atlanma/iptal sebepleri (ekranda `messages.skip.<SEBEP>`). */
export const MESSAGE_SKIP_REASONS = [
  'CUSTOMER_SMS_OFF',
  'CUSTOMER_EMAIL_OFF',
  'CUSTOMER_NOT_ACTIVE',
  'NO_PHONE',
  'NO_EMAIL',
  'USER_OPTED_OUT',
  'EMAIL_SUPPRESSED',
  'SMS_LIMIT',
  'PROVIDER_NOT_CONFIGURED',
  'WHATSAPP_DISABLED',
  'SUBSCRIPTION_REVOKED',
  'EXPIRED',
  'DUPLICATE',
  /** Aşama 14 (Karar 6): müşterinin uygulama bildirimi açık, "uygulamada bildirimi açık olana SMS gönderme" ayarı açık. */
  'APP_PUSH_ACTIVE',
  /** Kullanıcı denemesi düzeltmeleri (18.12.2026): firma bu mesaj türünü "Mesaj metinleri"nden kapattı. */
  'KIND_DISABLED',
  /** Aşama 15: sistem yedeğe döndürüldü; yedekte "bekliyor" görünen ama vakti geçmiş mesaj zaten gönderilmiş olabilir, tekrar gönderilmez. */
  'RESTORED_FROM_BACKUP',
] as const;
export type MessageSkipReason = (typeof MESSAGE_SKIP_REASONS)[number];

/** Bekletme sebebi (durum "Sırada" iken): sessiz saat. */
export const MESSAGE_HOLD_REASONS = ['QUIET_HOURS'] as const;

/** Geçici hatada en fazla 4 deneme: hemen, +1 dk, +5 dk, +30 dk (dördüncüsü de olmazsa "Hata"). */
export const MESSAGE_MAX_ATTEMPTS = 4;
export const MESSAGE_RETRY_MINUTES = [1, 5, 30, 120] as const;

// ---------- SMS uzunluğu ----------

/** Türkçe harfleri GSM alfabesine çevirir (tek SMS'e daha çok karakter sığar, her telefonda düzgün görünür). */
export function toGsm(text: string): string {
  const map: Record<string, string> = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U', â: 'a', î: 'i', û: 'u' };
  return text.replace(/[çÇğĞıİöÖşŞüÜâîû]/g, (c) => map[c] ?? c);
}

const GSM_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
);
const GSM_EXT = new Set('^{}\\[~]|€');

export interface SmsLength {
  /** Gönderimdeki metin (Türkçe harfler düz harfe çevrilmiş) — önizleme bunu gösterir. */
  text: string;
  encoding: 'GSM' | 'UNICODE';
  /** Karakter sayısı (GSM'de ^{}[]~|€\ iki sayılır). */
  chars: number;
  /** Kaç SMS tutar. */
  segments: number;
  /** Tek SMS sınırı (160 / 70). */
  singleLimit: number;
}

/** SMS'in kaç parça (kaç SMS) tutacağı: 160 karakter = 1 SMS; uzun mesaj 153'erli parçalar. Latin dışı harfte 70/67. */
export function smsLength(raw: string): SmsLength {
  const text = toGsm(raw);
  let gsm = true;
  let chars = 0;
  for (const c of text) {
    if (GSM_BASIC.has(c)) chars += 1;
    else if (GSM_EXT.has(c)) chars += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (!gsm) {
    const n = [...text].length;
    return { text, encoding: 'UNICODE', chars: n, segments: n === 0 ? 0 : n <= 70 ? 1 : Math.ceil(n / 67), singleLimit: 70 };
  }
  return { text, encoding: 'GSM', chars, segments: chars === 0 ? 0 : chars <= 160 ? 1 : Math.ceil(chars / 153), singleLimit: 160 };
}

// ---------- Mesaj türleri ve değişkenler ----------

export type MessageAudience = 'CUSTOMER' | 'STAFF' | 'SELF';

interface KindDef {
  audience: MessageAudience;
  /** Metni olan kanallar (PUSH metni zil bildiriminden gelir). */
  channels: readonly ('SMS' | 'EMAIL')[];
  /** İzinli değişkenler (beyaz liste). */
  vars: readonly string[];
  /** Silinemeyen değişkenler (bağlantı içeren mesajda bağlantı). */
  required: readonly string[];
  /** Firma ayarlarından düzenlenebilir mi (müşteri mesajları). */
  editable: boolean;
  /** Her zaman acil (sessiz saat ve aylık sınır uygulanmaz). */
  urgent?: boolean;
  /** Firma "Mesaj metinleri"nden bu mesajı tamamen kapatabilir (varsayılan açık). */
  optional?: boolean;
}

const C = (channels: KindDef['channels'], vars: string[], required: string[] = []): KindDef => ({ audience: 'CUSTOMER', channels, vars: ['company', ...vars], required, editable: true });
const S = (channels: KindDef['channels'], vars: string[], urgent = true): KindDef => ({ audience: 'STAFF', channels, vars, required: [], editable: false, urgent });

export const MESSAGE_KINDS = {
  // Müşteri (bina yöneticisi / cari / portal kullanıcısı)
  MAINTENANCE_UNSIGNED: C(['SMS'], ['building', 'date', 'link'], ['link']),
  MAINTENANCE_FORM: C(['EMAIL'], ['building', 'elevator', 'number', 'date', 'link'], ['link']),
  FAULT_UNSIGNED: C(['SMS'], ['building', 'number', 'date', 'link'], ['link']),
  FAULT_FORM: C(['EMAIL'], ['building', 'elevator', 'number', 'date', 'link'], ['link']),
  FAULT_ON_THE_WAY: { ...C(['SMS'], ['building', 'number']), urgent: true },
  FAULT_RECEIVED: C(['EMAIL'], ['building', 'elevator', 'number']),
  /**
   * Kullanıcı denemesi düzeltmeleri (18.12.2026, proje sahibi kararı): ofisin panelden açtığı (mahsur olmayan) arızada
   * bina yöneticisine kısa "arızanız alındı" SMS'i. Yalnız yönetici telefonuna (cari telefonuna düşmez); firma kapatabilir.
   */
  FAULT_OFFICE_RECEIVED: { ...C(['SMS'], ['building', 'elevator', 'number']), optional: true },
  /**
   * Arızadan elle SMS (20.12.2026): ofisin hazır metinden seçtiği ya da yazdığı metin ({body}). Metin her seferinde
   * ofiste yazıldığı için şablonu düzenlenmez; başında firma adı vardır.
   */
  FAULT_MANUAL: { ...C(['SMS'], ['building', 'number', 'body'], ['body']), editable: false },
  PORTAL_APPROVED: C(['SMS'], ['link'], ['link']),
  PORTAL_REJECTED: C(['SMS'], []),
  /** Ofis rehber kişisini portala ekledi (elle veya onaylı tekliften): şifre belirleme bağlantısı. */
  PORTAL_ADDED: C(['SMS'], ['link'], ['link']),
  QUOTE_SENT: C(['SMS', 'EMAIL'], ['building', 'number', 'link'], ['link']),
  /**
   * Ar-Ge tur 8 (zam bildirimi): sözleşme yenileme teklifi gönderilirken QUOTE_SENT yerine. Yeni aylık ücret ({amount},
   * müşterinin ödeyeceği satış fiyatı; maliyet değil) ve geçerlilik tarihi ({date} = yeni dönem başı).
   */
  QUOTE_RENEWAL_SENT: C(['SMS', 'EMAIL'], ['building', 'number', 'amount', 'date', 'link'], ['link']),
  /** Ek istekler 1: ofis müşteri adına onay/ret kaydetti — yöneticiye yalnızca bilgi e-postası (SMS yok, maliyet kuralı). */
  QUOTE_OFFICE_APPROVED: C(['EMAIL'], ['building', 'number', 'person', 'date', 'link'], ['link']),
  QUOTE_OFFICE_REJECTED: C(['EMAIL'], ['building', 'number', 'person', 'date', 'link'], ['link']),
  WORK_ORDER_CUSTOMER_WAIT: C(['SMS', 'EMAIL'], ['building', 'number', 'tasks', 'link'], ['link']),
  WORK_ORDER_DELIVERED: C(['SMS', 'EMAIL'], ['building', 'number', 'date', 'link'], ['link']),
  WORK_ORDER_DELIVERED_UNSIGNED: C(['SMS', 'EMAIL'], ['building', 'number', 'date', 'pdf', 'link'], ['pdf', 'link']),
  INSPECTION_LABEL_DUE: C(['SMS', 'EMAIL'], ['building', 'elevator', 'date']),
  INSPECTION_APPOINTMENT: C(['SMS', 'EMAIL'], ['building', 'elevator', 'date', 'window', 'body']),
  PAYMENT_RECEIPT: C(['SMS', 'EMAIL'], ['amount', 'number', 'link'], ['link']),
  PAYMENT_REMINDER: C(['SMS', 'EMAIL'], ['customer', 'amount', 'link'], ['link']),
  STATEMENT: C(['EMAIL'], ['customer', 'period']),
  /**
   * 22.12.2026: panelden duyurunun isteğe bağlı SMS'i (ücretli, varsayılan kapalı). Metin her duyuruda ofiste yazıldığı
   * için şablonu düzenlenmez; başında firma adı vardır. Kritik duyuruda acil (sessiz saati aşar).
   */
  ANNOUNCEMENT: { ...C(['SMS'], ['title', 'body'], ['body']), editable: false },
  /** Aşama 13: bina yöneticisine aylık bakım özeti (ofis tek tıkla gönderir; fiyat/borç/maliyet yok). */
  MONTHLY_SUMMARY: C(['EMAIL'], ['building', 'period', 'link'], ['link']),
  /**
   * Ar-Ge tur 11 (memnuniyet anketi): sahada kapatılan arızadan sonra bina yöneticisinin telefonuna tek soruluk anket
   * bağlantısı (1–5 yıldız + yorum). Yalnız "Mesaj ayarları > Memnuniyet anketi" açıksa; aynı binaya en çok 30 günde bir.
   */
  FAULT_SURVEY: C(['SMS'], ['building', 'number', 'link'], ['link']),
  // Personel (düzenlenemez)
  FAULT_TRAPPED: S(['SMS'], ['building', 'address', 'elevator', 'number', 'link']),
  FAULT_TRAPPED_UNCLAIMED: S(['SMS'], ['building', 'elevator', 'number', 'minutes', 'link']),
  FAULT_ON_CALL: S(['SMS'], ['building', 'elevator', 'number', 'link']),
  FAULT_NO_ON_CALL: S(['SMS'], ['building', 'elevator', 'number', 'link']),
  /** Denetim 24.12.2026: mesai dışında elle atanan (mahsur olmayan) arızada atanan kişiye. */
  FAULT_ASSIGNED: S(['SMS'], ['building', 'elevator', 'number', 'link']),
  /** Denetim 24.12.2026: mesai dışı mahsur arızada atanan kişi (nöbetçi) süre içinde yanıt vermedi; yetkililere bir kez. */
  FAULT_TRAPPED_UNSEEN: S(['SMS'], ['building', 'elevator', 'number', 'minutes', 'link']),
  /** Zil bildiriminin anlık bildirim (push) kopyası; metni `notifications.*` çevirisinden. */
  NOTIFICATION: { audience: 'STAFF', channels: [], vars: [], required: [], editable: false },
  // Kişinin kendisi
  PASSWORD_RESET: { audience: 'SELF', channels: ['SMS'], vars: ['code'], required: [], editable: false, urgent: true },
  PASSWORD_RESET_EMAIL: { audience: 'SELF', channels: ['EMAIL'], vars: ['company', 'link', 'minutes'], required: [], editable: false, urgent: true },
  SMS_TEST: { audience: 'SELF', channels: ['SMS'], vars: [], required: [], editable: false, urgent: true },
  /** Denetim guvenlik-02: portal kaydında telefon doğrulama kodu (firma ayarı açıksa). Gövdesi kayıtta maskelenir. */
  PORTAL_REGISTER_CODE: { audience: 'SELF', channels: ['SMS'], vars: ['code'], required: [], editable: false, urgent: true },
  /**
   * Güvenlik incelemesi madde 15 (23.12.2026): kişi kendi iki adımlı doğrulamasını kapattı (şifre + kod ile). Kişinin
   * kendi telefonuna hemen gider; "siz yapmadıysanız" uyarısı. Kapatılamaz, düzenlenemez.
   */
  SECURITY_2FA_DISABLED: { audience: 'SELF', channels: ['SMS'], vars: ['company'], required: [], editable: false, urgent: true },
  /**
   * Aşama 13: haftalık yönetim özeti (yalnız sayılar; kişi adı/telefonu ve ek yok). Alıcı: report.dashboard sahibi
   * personel; kişi "Profilim > Bildirimler"den kapatabilir (REPORT_DIGEST kategorisi).
   */
  REPORT_DIGEST: S(['EMAIL'], ['company', 'period', 'revenue', 'payments', 'openBalance', 'maintenanceRate', 'faults', 'faultTimes', 'pendingQuotes', 'expiredLabels', 'staffCash', 'link'], false),
  /**
   * Aşama 15: firma sahiplerine sistem uyarıları (SMS). Yedekten dönüş sonucu hemen (acil: sahip başlattı); yedek
   * alınamadı ve disk doluyor uyarıları gece uyandırmaz (acil değil; personel SMS'inde sessiz saat yok, gün içinde bir kez).
   */
  BACKUP_RESTORED: S(['SMS'], ['date', 'link']),
  BACKUP_RESTORE_FAILED: S(['SMS'], ['date', 'link']),
  BACKUP_FAILED: S(['SMS'], ['hours', 'link'], false),
  DISK_FULL: S(['SMS'], ['percent', 'link'], false),
  /** guvenlik-11 (24.12.2026): aylık geri yükleme denemesi başarısız oldu; yedek yöneticilerine bir kez. */
  BACKUP_TEST_FAILED: S(['SMS'], ['link'], false),
} as const satisfies Record<string, KindDef>;

export type MessageKind = keyof typeof MESSAGE_KINDS;
export const MESSAGE_KIND_KEYS = Object.keys(MESSAGE_KINDS) as MessageKind[];
export const EDITABLE_MESSAGE_KINDS = MESSAGE_KIND_KEYS.filter((k) => MESSAGE_KINDS[k].editable);
export const kindDef = (k: MessageKind): KindDef => MESSAGE_KINDS[k];
/** Firmanın kapatabildiği mesaj türleri. */
export const OPTIONAL_MESSAGE_KINDS = MESSAGE_KIND_KEYS.filter((k) => kindDef(k).optional === true);
export const isOptionalKind = (k: string): k is MessageKind => (OPTIONAL_MESSAGE_KINDS as string[]).includes(k);

/** Metindeki {değişken} adları (sırasıyla, tekrarsız). */
export function templateVars(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]!))];
}

/** Değişkenleri doldurur; tanımsız değişken boş kalır. */
export function fillTemplate(text: string, params: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{([A-Za-z_]\w*)\}/g, (_, k: string) => {
    const v = params[k];
    return v === null || v === undefined ? '' : String(v);
  });
}

export type TemplateIssue =
  | { code: 'UNKNOWN_VARIABLE'; field: 'subject' | 'body'; variable: string }
  | { code: 'MISSING_REQUIRED_VARIABLE'; field: 'body'; variable: string }
  | { code: 'BROKEN_BRACES'; field: 'subject' | 'body' }
  | { code: 'CHANNEL_NOT_SUPPORTED' }
  | { code: 'NOT_EDITABLE' };

/**
 * Firma metninin doğrulaması: yalnızca beyaz listedeki değişkenler; bağlantı değişkeni silinemez;
 * süslü parantezler eşli olmalı (yarım silinmiş değişken kabul edilmez).
 */
export function validateTemplate(kind: MessageKind, channel: 'SMS' | 'EMAIL', t: { subject?: string | null; body: string }): TemplateIssue[] {
  const def = kindDef(kind);
  if (!def.editable) return [{ code: 'NOT_EDITABLE' }];
  if (!def.channels.includes(channel)) return [{ code: 'CHANNEL_NOT_SUPPORTED' }];
  const issues: TemplateIssue[] = [];
  const check = (field: 'subject' | 'body', text: string) => {
    const stripped = text.replace(/\{([A-Za-z_]\w*)\}/g, '');
    if (/[{}]/.test(stripped)) issues.push({ code: 'BROKEN_BRACES', field });
    for (const v of templateVars(text)) if (!def.vars.includes(v)) issues.push({ code: 'UNKNOWN_VARIABLE', field, variable: v });
  };
  check('body', t.body);
  if (channel === 'EMAIL' && t.subject) check('subject', t.subject);
  const present = new Set(templateVars(t.body));
  for (const v of def.required) if (!present.has(v)) issues.push({ code: 'MISSING_REQUIRED_VARIABLE', field: 'body', variable: v });
  return issues;
}

/** Önizleme için örnek değerler (gerçek uzunluğa yakın). */
export const TEMPLATE_SAMPLE: Record<string, string> = {
  company: 'Artlift Asansör',
  building: 'Yıldız Apartmanı',
  elevator: 'A Blok',
  address: 'Nilüfer, Bursa',
  number: 'BK-2026-0123',
  date: '16.12.2026',
  link: 'https://panel.artlift.com.tr/f/ornek-bakim-formu',
  pdf: 'https://panel.artlift.com.tr/f/ornek-bakim-formu',
  tasks: 'Kuyu aydınlatması',
  amount: '₺2.500,00',
  customer: 'Yıldız Apt. Yönetimi',
  window: ' 10:00-12:00',
  body: ' Kuruluş: TSE.',
  period: '01.11.2026 – 30.11.2026',
  minutes: '10',
  code: '123456',
};

// ---------- Firma mesaj ayarları ----------

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'errors.invalid_time');
const optionalEmail = z.union([z.literal(''), z.email('errors.invalid_email')]);

export const messagingSettingsSchema = z.object({
  /** Müşteriye sessiz saat (acil mesajlar hariç SMS bekletilir, sabah gider). */
  quietHours: z
    .object({ enabled: z.boolean().default(true), start: hhmm.default('21:00'), end: hhmm.default('08:30') })
    .default({ enabled: true, start: '21:00', end: '08:30' }),
  /** Aylık SMS sınırı (parça sayısı; boş = sınır yok). */
  smsMonthlyLimit: z.coerce.number().int().min(1, 'errors.invalid_number').max(10_000_000, 'errors.invalid_number').nullable().default(null),
  /** Sınır dolunca: yalnız uyarı (WARN) veya acil olmayanları durdur (STOP). */
  smsLimitAction: z.enum(['WARN', 'STOP']).default('WARN'),
  /** Mesai içinde mahsur arıza bu kadar dakika üstlenilmezse seçili yetkililere SMS (boş = kapalı). */
  trappedSmsInHoursMinutes: z.coerce.number().int().min(1, 'errors.invalid_number').max(120, 'errors.invalid_number').nullable().default(10),
  /** Müşteri e-postayı "yanıtla" deyince gidecek adres (boşsa firma e-postası). */
  replyToEmail: optionalEmail.default(''),
  /** E-postada görünen gönderen adı (boşsa firma adı). */
  senderName: z.string().trim().max(80, 'errors.too_long').default(''),
  /** WhatsApp (Meta doğrulamasından sonra açılır; altyapı hazır, gönderim yer tutucu). */
  whatsappEnabled: z.boolean().default(false),
  /**
   * Aşama 14 (Karar 6): müşteri SMS'i yazılırken aynı telefonlu, kapsamı tutan ve uygulama bildirimi açık portal
   * kullanıcısı varsa SMS atlanır (APP_PUSH_ACTIVE). Varsayılan kapalı; acil SMS hiçbir zaman atlanmaz.
   */
  skipSmsWhenPush: z.boolean().default(false),
  /**
   * Ar-Ge tur 11: arıza sahada kapanınca bina yöneticisine memnuniyet anketi SMS'i. SMS maliyeti nedeniyle varsayılan
   * KAPALI; aynı binaya en çok `SURVEY_INTERVAL_DAYS` günde bir gider.
   */
  surveyEnabled: z.boolean().default(false),
});
export type MessagingSettings = z.output<typeof messagingSettingsSchema>;
export const DEFAULT_MESSAGING_SETTINGS: MessagingSettings = messagingSettingsSchema.parse({});

/** Sessiz saat içinde mi (gece yarısını aşan aralık desteklenir). `minutes`: yerel saatin gün içi dakikası. */
export function inQuietHours(minutes: number, q: MessagingSettings['quietHours']): boolean {
  if (!q.enabled) return false;
  const s = Number(q.start.slice(0, 2)) * 60 + Number(q.start.slice(3));
  const e = Number(q.end.slice(0, 2)) * 60 + Number(q.end.slice(3));
  if (s === e) return false;
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/** Sessiz saatin bitişine kalan dakika (sessiz saat dışında 0). */
export function minutesUntilQuietEnd(minutes: number, q: MessagingSettings['quietHours']): number {
  if (!inQuietHours(minutes, q)) return 0;
  const e = Number(q.end.slice(0, 2)) * 60 + Number(q.end.slice(3));
  return (e - minutes + 1440) % 1440;
}

// ---------- Kişisel bildirim tercihleri ----------

/**
 * Kategoriler. Personel: anlık bildirim (push) kategori bazında kapatılabilir; acil olanlar kilitli.
 * Portal kullanıcısı: kendine giden e-postaları kapatabilir (carinin ayarı her zaman üst sınırdır).
 */
export const NOTIFICATION_CATEGORIES = {
  URGENT_FAULTS: { side: 'COMPANY', channel: 'PUSH', locked: true },
  NEW_FAULTS: { side: 'COMPANY', channel: 'PUSH', locked: false },
  MY_WORK: { side: 'COMPANY', channel: 'PUSH', locked: false },
  OFFICE_ALERTS: { side: 'COMPANY', channel: 'PUSH', locked: false },
  PORTAL_EMAILS: { side: 'CUSTOMER', channel: 'EMAIL', locked: false },
  /** Aşama 13: haftalık yönetim özeti e-postası (yalnız yönetim paneli yetkisi olanlara gider). */
  REPORT_DIGEST: { side: 'COMPANY', channel: 'EMAIL', locked: false },
  /** Aşama 14: müşteriye uygulama bildirimi (teklif, bakım yapıldı, arıza kapandı...). Kapatılabilir. */
  CUSTOMER_UPDATES: { side: 'CUSTOMER', channel: 'PUSH', locked: false },
  /** Aşama 14: müşteriye acil uygulama bildirimi (yalnız "ekip yolda"). Kapatılamaz. */
  CUSTOMER_URGENT: { side: 'CUSTOMER', channel: 'PUSH', locked: true },
  /**
   * 19.12.2026 (sahip isteği): "Mesaini başlat / bitir" hatırlatmaları. Her iş günü iki kez geldiği için "Bana atanan
   * işler"den ayrı tutulur: kişi yalnız bunları kapatabilir (kapatan kişiye sabah/akşam hatırlatması hiç yazılmaz).
   */
  ATTENDANCE_REMINDERS: { side: 'COMPANY', channel: 'PUSH', locked: false },
  /**
   * Ar-Ge tur 8: "AR-… hedef süreyi aştı" (sahaya varış hedefi geçti). Atanmış teknisyene ve arıza atama yetkisi
   * olanlara arıza başına bir kez gider. Kapatılabilir (zilde yine görünür).
   */
  FAULT_OVERDUE: { side: 'COMPANY', channel: 'PUSH', locked: false },
  /** Ar-Ge tur 11: "Görevinizin zamanı geldi" (görev atanan kişiye son zamanında bir kez). Kapatılabilir (zilde yine görünür). */
  TASK_REMINDERS: { side: 'COMPANY', channel: 'PUSH', locked: false },
} as const;
export type NotificationCategory = keyof typeof NOTIFICATION_CATEGORIES;
export const NOTIFICATION_CATEGORY_KEYS = Object.keys(NOTIFICATION_CATEGORIES) as NotificationCategory[];

/** Zil bildirim türü → kategori. Mahsur kalma, kendisine atanan arıza ve acil mesaj hatası kapatılamaz. */
const STAFF_OWN_NOTIFICATIONS = [
  'leave.approved',
  'leave.rejected',
  'leave.cancelled',
  'leave.accrued',
  'advance.approved',
  'advance.rejected',
  'advance.paid',
  'expense.approved',
  'expense.rejected',
  'asset.signature_pending',
  'maintenance.reassigned',
  // Aşama 13: arka planda hazırlanan Excel dosyası hazır
  'report.export_ready',
];
/** Ek istekler 1: kişi kapatamaz, gece de sesli gelir (acil parça talebi, tekrar uyarısı, parça onaylandı). */
const URGENT_PART_NOTIFICATIONS = ['fault.parts_requested', 'fault.parts_request_escalated', 'fault.parts_approved'];
/** Aşama 14: müşteri tarafı zil bildirimleri (uygulamada zil listesi + uygulama bildirimi). */
export const CUSTOMER_NOTIFICATION_TYPES = [
  'portal.fault_received',
  'portal.fault_on_the_way',
  'portal.fault_closed',
  'portal.maintenance_done',
  'portal.quote_sent',
  'portal.parts_approval_needed',
  'portal.work_order_customer_wait',
  'portal.work_order_delivered',
  'portal.label_due',
  'portal.inspection_appointment',
  'portal.registration_approved',
  'portal.registration_rejected',
  'portal.payment_receipt',
  /** 22.12.2026: ofisin elle gönderdiği ödeme hatırlatması (tutar bildirime girmez; dokununca ekstre açılır). */
  'portal.payment_reminder',
  /** 22.12.2026: panelden duyuru (seviyeye göre üç tür; kritik acil ve kapatılamaz). */
  'portal.announcement_critical',
  'portal.announcement_urgent',
  'portal.announcement_important',
  /** 22.12.2026: firmadan müşterinin konuşmasına yanıt geldi. */
  'portal.message_reply',
] as const;
export type CustomerNotificationType = (typeof CUSTOMER_NOTIFICATION_TYPES)[number];
export const isCustomerNotification = (type: string): type is CustomerNotificationType => (CUSTOMER_NOTIFICATION_TYPES as readonly string[]).includes(type);

/** Mesai hatırlatmaları (sabah başlat, akşam bitir, geç "unuttun"). */
export const ATTENDANCE_REMINDER_NOTIFICATIONS = ['attendance.start_reminder', 'attendance.end_reminder', 'attendance.forgot_checkout'] as const;

// ---------- Memnuniyet anketi (Ar-Ge tur 11) ----------

/** Aynı binaya iki anket arasında en az bu kadar gün. */
export const SURVEY_INTERVAL_DAYS = 30;
/** Anket bağlantısının ömrü (gün): sonra "süresi doldu". */
export const SURVEY_LINK_DAYS = 14;
/** Bu puan ve altı "düşük puan": arıza atama yetkisi olanlara bir kez bildirim. */
export const SURVEY_LOW_RATING = 2;
/** Düşük puan bildirimi (zil + anlık bildirim). */
export const SURVEY_LOW_NOTIFICATION = 'fault.survey_low';
/** Anket bağlantısı anahtarı: tahmin edilemez, URL'de güvenli karakterler. */
export const SURVEY_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const surveyAnswerSchema = z.object({
  rating: z.coerce.number().int('errors.invalid_number').min(1, 'errors.invalid_number').max(5, 'errors.invalid_number'),
  comment: z.string().trim().max(500, 'errors.too_long').default(''),
});
export type SurveyAnswerInput = z.input<typeof surveyAnswerSchema>;

/**
 * Denetim 24.12.2026 (backend-saha-07): işi üzerinden alınan kişiye giden bildirimler (arıza iptal / devir / ofisten
 * kapatma; iş emri iptal / ekipten çıkarma). Uygulama bildirimi; acil değil, SMS yok; "Bana atanan işler" kategorisi.
 */
export const FAULT_CANCELLED_NOTIFICATION = 'fault.cancelled';
export const FAULT_REASSIGNED_NOTIFICATION = 'fault.reassigned';
export const FAULT_OFFICE_RESOLVED_NOTIFICATION = 'fault.office_resolved';
export const WORK_ORDER_CANCELLED_NOTIFICATION = 'workorder.cancelled';
export const WORK_ORDER_REMOVED_NOTIFICATION = 'workorder.removed';
const TAKEN_WORK_NOTIFICATIONS: readonly string[] = [
  FAULT_CANCELLED_NOTIFICATION,
  FAULT_REASSIGNED_NOTIFICATION,
  FAULT_OFFICE_RESOLVED_NOTIFICATION,
  WORK_ORDER_CANCELLED_NOTIFICATION,
  WORK_ORDER_REMOVED_NOTIFICATION,
];

/**
 * Denetim 24.12.2026 (backend-saha-13): nöbet bildirimleri. Kişiye: nöbet verildi / alındı / dönüşümlü plan ("Bana atanan
 * işler"); nöbeti yönetenlere: gelecek haftanın nöbetçisi yok (ofis uyarısı). Uygulama bildirimi; acil değil, SMS yok.
 */
export const ONCALL_ASSIGNED_NOTIFICATION = 'oncall.assigned';
export const ONCALL_ASSIGNED_MANY_NOTIFICATION = 'oncall.assigned_many';
export const ONCALL_REMOVED_NOTIFICATION = 'oncall.removed';
export const ONCALL_NEXT_WEEK_EMPTY_NOTIFICATION = 'oncall.next_week_empty';
const ONCALL_OWN_NOTIFICATIONS: readonly string[] = [ONCALL_ASSIGNED_NOTIFICATION, ONCALL_ASSIGNED_MANY_NOTIFICATION, ONCALL_REMOVED_NOTIFICATION];

/** Ar-Ge tur 8: hedef süre aşıldı bildirimi. */
export const FAULT_OVERDUE_NOTIFICATION = 'fault.overdue';

export function notificationCategory(type: string): NotificationCategory {
  if (type === 'portal.fault_on_the_way' || type === 'portal.announcement_critical') return 'CUSTOMER_URGENT';
  if (isCustomerNotification(type)) return 'CUSTOMER_UPDATES';
  if (type === 'fault.trapped' || type === 'fault.assigned' || type === 'message.urgent_failed') return 'URGENT_FAULTS';
  if (URGENT_PART_NOTIFICATIONS.includes(type)) return 'URGENT_FAULTS';
  if (type === 'fault.parts_rejected') return 'MY_WORK';
  if (TAKEN_WORK_NOTIFICATIONS.includes(type)) return 'MY_WORK';
  if (ONCALL_OWN_NOTIFICATIONS.includes(type)) return 'MY_WORK';
  // 22.12.2026: müşteri mesajı kişiye/ekibine yazılmıştır (yeni, yanıt, atama).
  if (type.startsWith('conversation.')) return 'MY_WORK';
  if (type === 'fault.new') return 'NEW_FAULTS';
  if (type === FAULT_OVERDUE_NOTIFICATION) return 'FAULT_OVERDUE';
  if (type === 'task.due') return 'TASK_REMINDERS';
  // Denetim 24.12.2026 (backend-saha-18): görev verildi / bağlı kayıt iptal edildi (kişinin kendi işi).
  if (type === 'task.assigned' || type === 'task.ref_cancelled') return 'MY_WORK';
  // 23.12.2026: ertelenen arızanın günü geldi (atanan teknisyen ve arızayı atayan ofis için kendi işi).
  if (type === 'fault.postponed_due') return 'MY_WORK';
  // Ar-Ge tur 6 kalanları: QR izni kararı isteyen teknisyenin kendi işi (sahada bekliyor).
  if (type === 'field.qr_permission_approved' || type === 'field.qr_permission_rejected') return 'MY_WORK';
  if (['workorder.assigned', 'workorder.start_reminder', 'workorder.rescheduled', 'inspection.appointment_assigned', 'inspection.appointment_reminder'].includes(type)) return 'MY_WORK';
  // Aşama 12: kişinin kendi işleri (izin/avans/harcama kararı, zimmet imzası, bakım devri)
  if (STAFF_OWN_NOTIFICATIONS.includes(type)) return 'MY_WORK';
  if ((ATTENDANCE_REMINDER_NOTIFICATIONS as readonly string[]).includes(type)) return 'ATTENDANCE_REMINDERS';
  return 'OFFICE_ALERTS';
}
/** Acil zil bildirimi (push sesli/öne çıkar). */
export const isUrgentNotification = (type: string) =>
  type === 'fault.trapped' || type === 'message.urgent_failed' || type === 'portal.fault_on_the_way' || type === 'portal.announcement_critical' || URGENT_PART_NOTIFICATIONS.includes(type);

/**
 * Aşama 14: Android bildirim kanalları (uygulama açılışta kurar). Kategori adlarıyla birebir eşleşir; e-posta
 * kategorileri uygulama bildirimi üretmez, gelirse "ofis uyarıları" kanalına düşer.
 */
export const ANDROID_CHANNELS = ['urgent_faults', 'new_faults', 'my_work', 'office_alerts', 'customer_updates', 'customer_urgent'] as const;
export type AndroidChannel = (typeof ANDROID_CHANNELS)[number];
export function androidChannelFor(category: NotificationCategory): AndroidChannel {
  switch (category) {
    case 'URGENT_FAULTS':
      return 'urgent_faults';
    case 'NEW_FAULTS':
      return 'new_faults';
    case 'MY_WORK':
    case 'ATTENDANCE_REMINDERS':
    case 'TASK_REMINDERS':
      return 'my_work';
    case 'CUSTOMER_UPDATES':
    case 'PORTAL_EMAILS':
      return 'customer_updates';
    case 'CUSTOMER_URGENT':
      return 'customer_urgent';
    default:
      return 'office_alerts';
  }
}

export const updatePreferencesSchema = z.object({
  items: z
    .array(z.object({ category: z.enum(NOTIFICATION_CATEGORY_KEYS as [NotificationCategory, ...NotificationCategory[]]), channel: z.enum(['PUSH', 'EMAIL']), enabled: z.boolean() }))
    .min(1)
    .max(20),
});

// ---------- Uç nokta şemaları ----------

export const messageListSchema = z.object({
  channel: z.enum(MESSAGE_CHANNELS).optional(),
  status: z.enum(MESSAGE_STATUSES).optional(),
  kind: z.enum(MESSAGE_KIND_KEYS as [MessageKind, ...MessageKind[]]).optional(),
  /** Alıcı (telefon/e-posta parçası). */
  recipient: z.string().trim().max(120).optional(),
  customerId: z.uuid().optional(),
  refType: z.string().trim().max(40).optional(),
  refId: z.uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageListQuery = z.output<typeof messageListSchema>;

export const resendMessageSchema = z.object({ confirm: z.boolean().default(false) });

export const messageTemplateSchema = z.object({
  subject: z.string().trim().max(200, 'errors.too_long').nullish(),
  body: z.string().trim().min(1, 'errors.required').max(4000, 'errors.too_long'),
});
/** Kapatılabilir mesaj türünü aç/kapat (`PUT /message-templates/:kind/enabled`). */
export const messageKindEnabledSchema = z.object({ enabled: z.boolean() });

export const messageTemplatePreviewSchema = messageTemplateSchema.extend({
  kind: z.enum(MESSAGE_KIND_KEYS as [MessageKind, ...MessageKind[]]),
  channel: z.enum(['SMS', 'EMAIL']),
});

/**
 * Güvenlik incelemesi (22.12.2026): sunucu abonelik adresine istek attığı için adres yalnız https ve tarayıcıların
 * bildirim servislerinden biri olabilir (Chrome/Edge/Opera: FCM, Firefox: Mozilla, Safari: Apple, eski Edge: WNS).
 * Aksi halde biri iç ağdaki bir adresi (veritabanı, bulut meta veri servisi) "abonelik" diye kaydedip sunucuya oraya
 * istek attırabilirdi (SSRF).
 */
export const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function isAllowedPushEndpoint(raw: string): boolean {
  let u: ParsedUrl;
  try {
    u = parseUrl(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
const pushEndpointSchema = z.url().max(1000).refine(isAllowedPushEndpoint, 'errors.invalid_push_endpoint');

export const pushSubscriptionSchema = z.object({
  endpoint: pushEndpointSchema,
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  userAgent: z.string().max(300).optional(),
});
export const pushUnsubscribeSchema = z.object({ endpoint: z.url().max(1000) });

export const usageQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_date').optional() });

export const passwordResetEmailRequestSchema = z.object({ phone: phoneSchema });
export const passwordResetEmailConfirmSchema = z.object({ token: z.string().min(20).max(200), newPassword: passwordSchema });

export const emailStatementSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date').optional(),
});

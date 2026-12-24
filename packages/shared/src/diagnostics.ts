import { z } from 'zod';

/**
 * Sorun giderme (21.12.2026 Cenk isteği; gereksinimler "Sorunları tara", mimari 15.10). Ayarlar > Sorunları tara:
 * yalnız `system.diagnose` izni olan (hazır rollerden yalnız yetkili) görür. Sunucu bölümü ayrıca `system.backup`
 * (yalnız ana firmada etkin) ister. Tarama yalnız okur; "Düzelt" yalnız aşağıdaki güvenli işlemler içindir.
 */
export const DIAGNOSTIC_SECTIONS = ['server', 'faults', 'maintenance', 'stock', 'finance', 'notifications', 'users'] as const;
export type DiagnosticSection = (typeof DIAGNOSTIC_SECTIONS)[number];

/** Kontroller (bölüm sırasıyla). Metinler çeviride: diagnostics.checks.<bölüm>.<kontrol>. */
export const DIAGNOSTIC_CHECKS = {
  // safety (24.12.2026 denetimi, guvenlik-28): canlıda korumaları kapatan ayarlar (hız sınırı, güvensiz çerez, sahte SMS).
  server: ['database', 'migrations', 'disk', 'memory', 'backup', 'jobs', 'sms_provider', 'safety'],
  faults: ['archived_assignee', 'archived_elevator', 'run_state', 'workorder_archived'],
  maintenance: ['archived_technician', 'no_technician', 'contract_scan_late', 'contract_ended', 'location_missing'],
  stock: ['balance_mismatch', 'negative'],
  finance: ['payment_entry', 'allocation_over'],
  notifications: ['outbox_stuck', 'failed', 'email', 'push'],
  users: ['orphan_sessions', 'owner_2fa', 'app_versions'],
} as const satisfies Record<DiagnosticSection, readonly string[]>;

export type DiagnosticCheckKey = {
  [S in DiagnosticSection]: `${S}.${(typeof DIAGNOSTIC_CHECKS)[S][number]}`;
}[DiagnosticSection];

export const DIAGNOSTIC_CHECK_KEYS = DIAGNOSTIC_SECTIONS.flatMap((s) => DIAGNOSTIC_CHECKS[s].map((c) => `${s}.${c}` as DiagnosticCheckKey));
export const isDiagnosticCheck = (v: string): v is DiagnosticCheckKey => (DIAGNOSTIC_CHECK_KEYS as string[]).includes(v);
export const sectionOf = (k: DiagnosticCheckKey) => k.split('.')[0] as DiagnosticSection;

/**
 * "Düzelt" düğmesi olan kontroller ve gereken ek izin. Yalnız güvenli işlemler: para/stok verisine dokunan düzeltme YOK.
 * - outbox_stuck: giden kutusu işçisini hemen çalıştırır (sıradaki mesajlar gönderilir).
 * - failed: geçici hatayla 4 denemede de gidemeyen mesajları yeniden sıraya koyar (yeni satır, Mesaj geçmişindeki "Yeniden gönder" gibi).
 * - orphan_sessions: arşivlenmiş/pasif kişinin açık kalmış oturumlarını kapatır (kişi zaten giremez; yalnız temizlik).
 * - contract_scan_late: günlük sözleşme taramasını bu firma için hemen çalıştırır (kendiliğinden uzama / süre dolumu).
 */
export const DIAGNOSTIC_FIXES = {
  'notifications.outbox_stuck': 'message.resend',
  'notifications.failed': 'message.resend',
  'users.orphan_sessions': 'user.manage_sessions',
  'maintenance.contract_scan_late': 'contract.manage',
} as const satisfies Partial<Record<DiagnosticCheckKey, string>>;
export type DiagnosticFixKey = keyof typeof DIAGNOSTIC_FIXES;
export const isDiagnosticFix = (v: string): v is DiagnosticFixKey => v in DIAGNOSTIC_FIXES;
/** Düzeltmede kayıt seçilen (önizlemedeki kayıtlara uygulanan) kontroller; diğerleri kayıtsız tek işlemdir. */
export const DIAGNOSTIC_FIX_WITH_IDS: DiagnosticFixKey[] = ['notifications.failed', 'users.orphan_sessions'];

export const DIAGNOSTIC_STATUSES = ['OK', 'WARN', 'ERROR', 'SKIPPED'] as const;
export type DiagnosticStatus = (typeof DIAGNOSTIC_STATUSES)[number];
/** SKIPPED nedenleri (metin: diagnostics.skipped.<neden>). */
export const DIAGNOSTIC_SKIP_REASONS = ['TIMEOUT', 'FAILED', 'NOT_MEASURABLE', 'NOT_INSTALLED', 'NO_JOBS'] as const;
export type DiagnosticSkipReason = (typeof DIAGNOSTIC_SKIP_REASONS)[number];

/** Kontrol başına ekranda gösterilen en çok kayıt; önizlemede en çok kayıt. */
export const DIAGNOSTIC_ITEM_LIMIT = 20;
export const DIAGNOSTIC_FIX_LIMIT = 200;
/** Tek sorgunun süre sınırı (sunucuyu yormasın; aşılırsa kontrol "ölçülemedi" olur). */
export const DIAGNOSTIC_STATEMENT_TIMEOUT_MS = 5_000;

const param = z.union([z.string(), z.number()]);
export const diagnosticItemSchema = z.object({
  id: z.string(),
  /** Kayıt başlığı (kod, numara, ad); dil içermez */
  title: z.string(),
  sub: z.string().nullable(),
  href: z.string().nullable(),
  /** Satır metni için değerler (diagnostics.checks.<kontrol>.item) */
  params: z.record(z.string(), param).nullable(),
});
export type DiagnosticItem = z.infer<typeof diagnosticItemSchema>;

export const diagnosticResultSchema = z.object({
  key: z.string(),
  section: z.enum(DIAGNOSTIC_SECTIONS),
  status: z.enum(DIAGNOSTIC_STATUSES),
  /** Etkilenen kayıt sayısı (sayılabilen kontrollerde) */
  count: z.number().int(),
  /** Açıklama metni değişkenleri (ICU); SKIPPED'de `reason` */
  params: z.record(z.string(), param),
  items: z.array(diagnosticItemSchema),
  /** Bağlantı: ilgili ekran (ör. /messages, /system/backups) */
  link: z.string().nullable(),
  /** "Düzelt" düğmesi gösterilsin mi (sorun var + güvenli düzeltme var + izin var) */
  fixable: z.boolean(),
  durationMs: z.number().int(),
});
export type DiagnosticResult = z.infer<typeof diagnosticResultSchema>;

export const diagnosticScanSchema = z.object({
  startedAt: z.string(),
  finishedAt: z.string(),
  durationMs: z.number().int(),
  sections: z.array(z.enum(DIAGNOSTIC_SECTIONS)),
  /** Sunucu bölümü bu kişiye açık mı (sistem firması + yedek izni) */
  serverAllowed: z.boolean(),
  summary: z.object({ ok: z.number().int(), warn: z.number().int(), error: z.number().int(), skipped: z.number().int() }),
  results: z.array(diagnosticResultSchema),
});
export type DiagnosticScan = z.infer<typeof diagnosticScanSchema>;

export const diagnosticScanRequestSchema = z.object({
  /** Boş/yok: tüm bölümler */
  sections: z.array(z.enum(DIAGNOSTIC_SECTIONS)).max(DIAGNOSTIC_SECTIONS.length).optional(),
});

export const diagnosticFixPreviewSchema = z.object({ check: z.string().refine(isDiagnosticFix) });
export const diagnosticFixSchema = z.object({
  check: z.string().refine(isDiagnosticFix),
  /** Önizlemede gösterilen kayıtlar (kayıt seçilen düzeltmelerde zorunlu); sunucu hâlâ sorunlu olanlara uygular */
  ids: z.array(z.string().uuid()).max(DIAGNOSTIC_FIX_LIMIT).default([]),
});

export interface DiagnosticFixPreview {
  check: DiagnosticFixKey;
  count: number;
  items: DiagnosticItem[];
}
export interface DiagnosticFixResult {
  check: DiagnosticFixKey;
  done: number;
}

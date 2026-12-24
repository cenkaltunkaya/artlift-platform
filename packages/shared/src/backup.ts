import { z } from 'zod';

/**
 * Aşama 15: yedekler ve tek tuşla geri dönüş (docs/02-mimari.md 15.3). Yedek adını sunucudaki betik üretir:
 * artlift-YYYYMMDD-HHMMSS-<tür>. API arşivlere erişmez; yalnız sunucunun yazdığı durum dosyalarını okur.
 */
export const BACKUP_KINDS = ['gece', 'yayin', 'acil', 'elle'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];
export const BACKUP_NAME_RE = /^artlift-\d{8}-\d{6}-(gece|yayin|acil|elle)$/;

export const backupIdSchema = z.string().regex(BACKUP_NAME_RE);

export const backupPrepareSchema = z.object({ backupId: backupIdSchema });

export const backupRestoreSchema = z.object({
  backupId: backupIdSchema,
  /** "Hazırla" adımının verdiği tek kullanımlık belirteç */
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  password: z.string().min(1).max(200),
  totp: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

/** Geri dönüş adımları (sunucudaki betik yazar; ekranda ilerleme olarak gösterilir). */
export const RESTORE_STEPS = ['BEKLIYOR', 'BAKIM', 'DURDURMA', 'ACIL_YEDEK', 'ANAHTAR', 'VERITABANI', 'DOSYALAR', 'GUNCELLEME', 'BASLATMA', 'SAGLIK', 'GERI_ALMA', 'TEMIZLIK', 'BITTI'] as const;
export type RestoreStep = (typeof RESTORE_STEPS)[number];

/** Geri dönüş hata kodları (betik ve istek denetimi). Bilinmeyen kod ekranda genel metinle gösterilir. */
export const RESTORE_ERRORS = [
  'ACIL_YEDEK_ALINAMADI',
  'ANAHTAR_FARKLI',
  'VERITABANI_YUKLENEMEDI',
  'VERITABANI_TAKAS',
  'DOSYALAR_YUKLENEMEDI',
  'MIGRATION',
  'SERVIS_DURDURULAMADI',
  'SERVIS_BASLATILAMADI',
  'SAGLIK_KONTROLU',
  'IMZA_GECERSIZ',
  'SURESI_DOLMUS',
  'TEKRAR',
  'YEDEK_YOK',
  'YEDEK_DOGRULANMAMIS',
  'BICIM',
  'ANAHTAR_YOK',
  /** Görev 3 saattir ilerleme yazmadı (sunucu kapandı vb.) */
  'ZAMAN_ASIMI',
] as const;

export interface BackupItem {
  id: string;
  kind: BackupKind;
  createdAt: string;
  size: number;
  verified: boolean;
}

export interface BackupRestoreState {
  id: string;
  /** BEKLIYOR: istek bırakıldı, sunucudaki görev henüz almadı. */
  status: 'BEKLIYOR' | 'CALISIYOR' | 'BASARILI' | 'BASARISIZ';
  step: RestoreStep | string;
  percent: number;
  backupId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface BackupOverview {
  /** Sunucuda yedek sistemi kurulu mu (durum dosyaları var mı) */
  installed: boolean;
  /** Geri dönüş açılabilir mi (imza anahtarı tanımlı) */
  restoreEnabled: boolean;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastAttemptOk: boolean | null;
  /** Son başarılı gece yedeği 26 saatten eski veya son deneme başarısız */
  stale: boolean;
  diskPercent: number | null;
  backups: BackupItem[];
  /** En yeni doğrulanmış gece yedeği (bilgi amaçlı; ekran her satırda "Geri yükle" gösterir) */
  latestNightlyId: string | null;
  restore: BackupRestoreState | null;
  /** guvenlik-11: aylık geri yükleme denemesinin son sonucu (hiç yapılmadıysa null). */
  restoreTest?: BackupRestoreTest | null;
  /** mimari-01: yedeğin sunucu DIŞINDAKİ ikinci kopyası (durum dosyası hiç yazılmadıysa null). */
  offsite?: BackupOffsite | null;
}

/** Sunucu dışı kopyanın bu kadar saattir yenilenmemesi uyarıdır (iki gece üst üste gitmedi). */
export const BACKUP_OFFSITE_STALE_HOURS = 50;

export interface BackupOffsite {
  /** Hedef tanımlı mı (BACKUP_COPY_TARGET). Hedefin adresi istemciye verilmez. */
  configured: boolean;
  lastCopyAt: string | null;
  lastAttemptOk: boolean | null;
  /** Tanımlı ama son deneme başarısız ya da son kopya BACKUP_OFFSITE_STALE_HOURS saatten eski. */
  stale: boolean;
}

/** Aylık geri yükleme denemesi: son gece yedeği geçici veritabanına gerçekten yüklenip sayılır, dosyalardan örnek açılır. */
export interface BackupRestoreTest {
  at: string;
  ok: boolean;
  backupId: string | null;
  /** Açılıp denenen dosya sayısı */
  files: number;
}

/** Son başarılı gece yedeği bu kadar saatten eskiyse uyarı (karar 4). */
export const BACKUP_STALE_HOURS = 26;
/** Disk doluluk uyarı eşiği (yüzde). */
export const DISK_ALERT_PERCENT = 80;

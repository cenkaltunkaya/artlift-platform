import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../db/prisma.service.js';
import { StorageService } from './storage.service.js';

/** Bu kadar saatten yeni dosyaya dokunulmaz (yükleme/işlem sürüyor olabilir; rapor dosyası kaydından önce yazılır). */
export const ORPHAN_MIN_AGE_HOURS = 24;
/** Karantinadaki dosya bu kadar gün sonra kalıcı silinir. */
export const QUARANTINE_KEEP_DAYS = 30;
const BATCH = 500;

export interface SweepResult {
  /** Diskte bakılan dosya sayısı */
  scanned: number;
  /** Karantinaya taşınan (kaydı olmayan) dosya sayısı */
  quarantined: number;
  bytes: number;
}

/**
 * Denetim 24.12.2026, mimari-15: sahipsiz dosya temizliği.
 *
 * Dosyalar veritabanı işlemi içinde, kayıttan ÖNCE diske yazılır; işlem son anda geri alınırsa dosya diskte kalır ama
 * `stored_file` satırı oluşmaz. Böyle bir dosyaya programın hiçbir ekranından ulaşılamaz (her indirme `stored_file`
 * üzerinden yapılır). Bu tarama firmanın klasöründeki dosyaları `stored_file.storage_key` ve `report_export.file_key` ile
 * karşılaştırır; en az 24 saatlik olup kaydı OLMAYAN dosyayı silmez, `_sahipsiz/` karantinasına taşır. Karantinadaki
 * dosya 30 gün sonra kalıcı silinir (o süre içinde geri taşınabilir; gece yedeği karantinayı da içerir).
 *
 * Kapsam dışı (bilerek): kaydı olan ama hiçbir işe bağlı görünmeyen dosyalar. `stored_file`'da "hangi kayda ait" alanı
 * yoktur; dosya kimlikleri onlarca tabloda dizi/tekil sütun olarak durur. Onları silmek veri silmektir ve ayrı iştir.
 */
@Injectable()
export class StorageSweepService {
  private readonly logger = new Logger('DosyaTemizligi');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  async sweepTenant(tenantId: string, now = new Date()): Promise<SweepResult> {
    const cutoff = now.getTime() - ORPHAN_MIN_AGE_HOURS * 3_600_000;
    const all = await this.storage.list(tenantId);
    const old = all.filter((f) => f.mtimeMs <= cutoff);
    const orphans: typeof old = [];
    for (let i = 0; i < old.length; i += BATCH) {
      const part = old.slice(i, i + BATCH);
      const keys = part.map((f) => f.key);
      const known = await this.prisma.tx(tenantId, async (tx) => {
        const [files, exports] = await Promise.all([
          tx.storedFile.findMany({ where: { storageKey: { in: keys } }, select: { storageKey: true } }),
          tx.reportExport.findMany({ where: { fileKey: { in: keys } }, select: { fileKey: true } }),
        ]);
        return new Set<string>([...files.map((f) => f.storageKey), ...exports.map((e) => e.fileKey!)]);
      });
      orphans.push(...part.filter((f) => !known.has(f.key)));
    }
    let bytes = 0;
    for (const f of orphans) {
      await this.storage.quarantine(f.key);
      bytes += f.size;
    }
    if (orphans.length > 0) {
      await this.prisma.tx(tenantId, (tx) =>
        this.audit.log(tx, { tenantId, action: 'system.orphan_files', entityType: 'tenant', entityId: tenantId, after: { files: orphans.length, bytes, sample: orphans.slice(0, 5).map((f) => f.key) } }),
      );
      this.logger.warn(`${tenantId}: ${orphans.length} sahipsiz dosya karantinaya alındı (${bytes} bayt)`);
    }
    return { scanned: all.length, quarantined: orphans.length, bytes };
  }

  /** Karantinada 30 günü dolanları kalıcı siler. */
  purge(now = new Date()) {
    return this.storage.purgeQuarantine(QUARANTINE_KEEP_DAYS * 86_400_000, now.getTime());
  }
}

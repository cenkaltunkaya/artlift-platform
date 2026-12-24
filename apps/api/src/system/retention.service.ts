import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { noteJobError, registerJob, trackJob } from '../common/job-heartbeat.js';
import { StorageSweepService } from '../storage/storage-sweep.service.js';

/** Süresi dolmuş doğrulama kodları (tek kullanımlık, işe yaramaz) bu kadar gün sonra silinir. */
export const VERIFICATION_CODE_KEEP_DAYS = 30;
export const RETENTION_MASK = '***';
const INTERVAL_MS = 6 * 3600_000;
const FIRST_DELAY_MS = 5 * 60_000;

type RetentionSettings = { retentionSessionMonths?: unknown; retentionMessageMonths?: unknown; retentionNotificationMonths?: unknown };
const months = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 120 ? v : 0);
function monthsAgo(now: Date, n: number) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
}

export interface RetentionResult {
  codes: number;
  sessions: number;
  messages: number;
  /** mimari-11: silinen okunmuş zil bildirimi */
  notifications: number;
}

/**
 * Denetim 24.12.2026, guvenlik-07: kişisel veriler için saklama süresi temizliği (KVKK "gerektiği kadar sakla").
 *  - Süresi dolmuş doğrulama kodları 30 gün sonra silinir (her zaman; kodun kendisi zaten özet olarak durur).
 *  - Firma ayarı `retentionSessionMonths` > 0 ise: bu kadar ay önce bitmiş (çıkış yapılmış ya da süresi dolmuş)
 *    oturum kayıtlarındaki cihaz bilgisi ve internet adresi boşaltılır. Satır silinmez.
 *  - Firma ayarı `retentionMessageMonths` > 0 ise: bu kadar aydan eski gönderilmiş mesajların metni, konusu ve
 *    alıcı numarası/adresi maskelenir. Satır (tür, tarih, durum, SMS parça sayısı) kalır; sayaçlar bozulmaz.
 *  - Firma ayarı `retentionNotificationMonths` > 0 ise (mimari-11): bu kadar aydan eski ve OKUNMUŞ zil bildirimleri silinir
 *    (bildirim bir kayıt değil, kaydın habercisidir; asıl kayıt ve işlem geçmişi durur). Okunmamışa dokunulmaz.
 * Üç ayar da varsayılan 0'dır (KAPALI): süreler avukatla belirlenmeden hiçbir kayıt maskelenmez. İşlem geçmişi
 * (audit_log) bu temizliğin kapsamında değildir. Desen diğer taramalarla aynı: zamanlayıcı testte kapalı; idempotent.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Saklama');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sweep: StorageSweepService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('retention', INTERVAL_MS, FIRST_DELAY_MS);
    const run = () => void trackJob('retention', () => this.runAll()).catch((e) => this.logger.error(e));
    setTimeout(run, FIRST_DELAY_MS).unref();
    this.timer = setInterval(run, INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runAll(now = new Date()) {
    const tenants = await this.prisma.client.tenant.findMany({ select: { id: true, settings: true } });
    for (const t of tenants) {
      try {
        await this.runTenant(t.id, (t.settings ?? {}) as RetentionSettings, now);
      } catch (e) {
        this.logger.error(e);
        noteJobError(e);
      }
      // mimari-15: kaydı olmayan dosyalar karantinaya (firma başına ayrı; biri hata verirse diğerleri sürer).
      try {
        await this.sweep.sweepTenant(t.id, now);
      } catch (e) {
        this.logger.error(e);
        noteJobError(e);
      }
    }
    try {
      await this.sweep.purge(now);
    } catch (e) {
      this.logger.error(e);
      noteJobError(e);
    }
  }

  async runTenant(tenantId: string, settings: RetentionSettings, now = new Date()): Promise<RetentionResult> {
    const sessionMonths = months(settings.retentionSessionMonths);
    const messageMonths = months(settings.retentionMessageMonths);
    const notificationMonths = months(settings.retentionNotificationMonths);
    return this.prisma.tx(tenantId, async (tx) => {
      const codes = (await tx.verificationCode.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - VERIFICATION_CODE_KEEP_DAYS * 86_400_000) } } })).count;
      let sessions = 0;
      if (sessionMonths) {
        const cutoff = monthsAgo(now, sessionMonths);
        sessions = (
          await tx.session.updateMany({
            where: { OR: [{ revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }], NOT: { ip: '', userAgent: '' } },
            data: { ip: '', userAgent: '' },
          })
        ).count;
      }
      let messages = 0;
      if (messageMonths) {
        const cutoff = monthsAgo(now, messageMonths);
        messages = (
          await tx.message.updateMany({
            where: { createdAt: { lt: cutoff }, status: { not: 'QUEUED' }, NOT: { body: RETENTION_MASK, to: '' } },
            data: { body: RETENTION_MASK, subject: null, to: '' },
          })
        ).count;
      }
      let notifications = 0;
      if (notificationMonths) {
        const cutoff = monthsAgo(now, notificationMonths);
        notifications = (await tx.notification.deleteMany({ where: { readAt: { not: null, lt: cutoff }, createdAt: { lt: cutoff } } })).count;
      }
      if (sessions || messages || notifications) {
        await this.audit.log(tx, { tenantId, action: 'system.retention_cleanup', entityType: 'tenant', entityId: tenantId, after: { sessions, messages, notifications, sessionMonths, messageMonths, notificationMonths } });
      }
      return { codes, sessions, messages, notifications };
    });
  }
}

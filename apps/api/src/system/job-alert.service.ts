import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { istanbulDate, localParts } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { usersWithPermission } from '../contracts/common.js';
import { notifyUsers } from '../messaging/outbox.js';
import { jobBeats, jobNeedsAlert, registerJob, trackJob, type JobHealth, type JobName } from '../common/job-heartbeat.js';
import { BackupService } from './backup.service.js';

const INTERVAL_MS = 10 * 60_000;

/**
 * mimari-03 (24.12.2026 denetimi): arka plan işleri (hatırlatma, sözleşme uzatma, borç yazma...) üst üste hata verir,
 * gecikir ya da takılırsa "Sorunları tara" izni olanlara kendiliğinden zil bildirimi gider. İş başına günde bir kez,
 * 08:00–22:00 arasında. İşler tüm sunucuya aittir; bildirim yalnız ana firmaya (yedek uyarılarıyla aynı kural) gider.
 * İş kayıtları bellektedir: süreç yeniden başlayınca sayaçlar sıfırlanır, uyarı yinelenmez (audit_log anahtarı günlük).
 */
@Injectable()
export class JobAlertService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('İşUyarı');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly backups: BackupService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('job_alerts', INTERVAL_MS, INTERVAL_MS);
    this.timer = setInterval(() => void trackJob('job_alerts', () => this.check()).catch((e) => this.logger.error(e)), INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Dönen: bu çağrıda bildirimi yazılan işler. */
  async check(now = new Date()): Promise<{ job: JobName; health: JobHealth }[]> {
    const bad = jobBeats()
      .map((j) => ({ job: j.name, health: jobNeedsAlert(j, now.getTime()), error: j.lastError }))
      .filter((x): x is { job: JobName; health: JobHealth; error: string | null } => x.health !== null && x.job !== 'job_alerts');
    if (!bad.length) return [];
    const minutes = localParts(now).minutes;
    if (minutes < 8 * 60 || minutes >= 22 * 60) return [];
    const tenant = await this.prisma.client.tenant.findUnique({ where: { slug: this.backups.tenantSlug }, select: { id: true } });
    if (!tenant) return [];
    const day = istanbulDate(now);
    const sent: { job: JobName; health: JobHealth }[] = [];
    for (const b of bad) {
      const key = `${b.job}:${day}`;
      const done = await this.prisma.tx(tenant.id, async (tx) => {
        const exists = await tx.auditLog.findFirst({ where: { action: 'system.job_alert', entityType: 'job', entityId: key }, select: { id: true } });
        if (exists) return false;
        await this.audit.log(tx, { tenantId: tenant.id, action: 'system.job_alert', entityType: 'job', entityId: key, after: { job: b.job, health: b.health, error: b.error } });
        const to = await usersWithPermission(tx, 'system.diagnose');
        await notifyUsers(tx, tenant.id, to, 'system.job_failed', { url: '/system/diagnostics', job: b.job, health: b.health });
        return true;
      });
      if (done) sent.push({ job: b.job, health: b.health });
    }
    return sent;
  }
}

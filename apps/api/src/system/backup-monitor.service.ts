import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BACKUP_NAME_RE, BACKUP_STALE_HOURS, DISK_ALERT_PERCENT, istanbulDate, localParts } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { usersWithPermission } from '../contracts/common.js';
import { notifyUsers } from '../messaging/outbox.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { BackupService } from './backup.service.js';
import { registerJob, trackJob } from '../common/job-heartbeat.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * Bu süreden eski sonuç dosyası bildirilmez. Gerekçe: yedeğe dönüş işlem geçmişini de yedeğin anına götürür; eski
 * sonuçlar (zaten bildirilmiş) bu yüzden ikinci kez bildirilmesin.
 */
const RESULT_WINDOW_MS = 6 * 3600_000;

interface ResultFile {
  id?: string;
  ad?: string;
  yedekZamani?: string;
  sebep?: string;
  sonuc?: string;
  geriAlindi?: boolean;
  acilYedek?: string | null;
  baslangic?: string;
  bitis?: string;
  kullanici?: string | null;
  hata?: string | null;
}

const ACTION = { BASARILI: 'system.backup_restored', BASARISIZ: 'system.backup_restore_failed', REDDEDILDI: 'system.backup_restore_rejected' } as const;

/**
 * Aşama 15 (mimari 15.3–15.4): sunucudaki görevin yazdığı geri dönüş sonuçlarını işlem geçmişine yazar ve sahiplere
 * bildirir; gece yedeği 26 saattir yoksa veya disk %80'i geçtiyse gün içinde bir kez uyarır. Yalnız ana firma.
 * Desen diğer taramalarla aynı: zamanlayıcı testte kapalı, testler elle çağırır; her iş idempotenttir.
 */
@Injectable()
export class BackupMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Yedek');
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly backups: BackupService,
    private readonly notify: ManagerNotifyService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('backup_results', 60_000, 15_000);
    registerJob('backup_alerts', 10 * 60_000, 90_000);
    const results = () => void trackJob('backup_results', () => this.processResults()).catch((e) => this.logger.error(e));
    const alerts = () =>
      void trackJob('backup_alerts', async () => {
        await this.checkAlerts();
        await this.checkRestoreTest();
        await this.checkOffsite();
      }).catch((e) => this.logger.error(e));
    setTimeout(results, 15_000).unref();
    setTimeout(alerts, 90_000).unref();
    this.timers.push(setInterval(results, 60_000), setInterval(alerts, 10 * 60_000));
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
  }

  private async tenantId(): Promise<string | null> {
    const t = await this.prisma.client.tenant.findUnique({ where: { slug: this.backups.tenantSlug }, select: { id: true } });
    return t?.id ?? null;
  }

  private async recipients(tx: Tx) {
    return usersWithPermission(tx, 'system.backup');
  }

  /** Geri dönüş sonuçları → işlem geçmişi + zil bildirimi + (başarılı/başarısız ise) sahiplere SMS. Dönen: işlenen sayı. */
  async processResults(now = new Date()): Promise<number> {
    const dir = join(this.backups.stateDir, 'sonuclar');
    let files: string[];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json') && UUID_RE.test(f.slice(0, -5)));
    } catch {
      return 0;
    }
    const tenantId = await this.tenantId();
    if (!tenantId) return 0;
    let n = 0;
    for (const f of files) {
      const path = join(dir, f);
      let r: ResultFile;
      try {
        if (statSync(path).size > 16 * 1024) continue;
        r = JSON.parse(readFileSync(path, 'utf8')) as ResultFile;
      } catch {
        continue;
      }
      const id = f.slice(0, -5);
      if (r.id !== id || !r.sonuc || !(r.sonuc in ACTION) || !r.bitis) continue;
      const finished = Date.parse(r.bitis);
      if (Number.isNaN(finished) || now.getTime() - finished > RESULT_WINDOW_MS) continue;
      const action = ACTION[r.sonuc as keyof typeof ACTION];
      const done = await this.prisma.tx(tenantId, async (tx) => {
        const exists = await tx.auditLog.findFirst({ where: { entityType: 'backup_restore', entityId: id, action: { in: Object.values(ACTION) } }, select: { id: true } });
        if (exists) return false;
        // İsteyen kişi geri dönülen veritabanında yoksa (yedekten sonra açılmış hesap) kayıt kişisiz yazılır.
        const requester = r.kullanici && UUID_RE.test(r.kullanici) ? await tx.user.findUnique({ where: { id: r.kullanici }, select: { id: true } }) : null;
        const backupId = typeof r.ad === 'string' && BACKUP_NAME_RE.test(r.ad) ? r.ad : null;
        const backupAt = r.yedekZamani && !Number.isNaN(Date.parse(r.yedekZamani)) ? new Date(r.yedekZamani) : null;
        await this.audit.log(tx, {
          tenantId,
          userId: requester?.id ?? null,
          action,
          entityType: 'backup_restore',
          entityId: id,
          after: {
            backupId,
            backupCreatedAt: backupAt?.toISOString() ?? null,
            reason: r.sebep ?? null,
            result: r.sonuc,
            rolledBack: r.geriAlindi === true,
            emergencyBackupId: typeof r.acilYedek === 'string' && BACKUP_NAME_RE.test(r.acilYedek) ? r.acilYedek : null,
            error: typeof r.hata === 'string' ? r.hata.slice(0, 60) : null,
            startedAt: r.baslangic ?? null,
            finishedAt: r.bitis,
          },
        });
        const owners = await this.recipients(tx);
        const to = [...new Set([...owners, ...(requester ? [requester.id] : [])])];
        await notifyUsers(tx, tenantId, to, action, { url: '/system/backups', backupId, requestId: id, error: r.hata ?? null });
        // Reddedilen istek (süresi dolmuş, imza geçersiz) yalnız zile düşer; sonuçlanan dönüş sahiplere SMS'le de bildirilir.
        if (r.sonuc !== 'REDDEDILDI' && backupAt) {
          const link = `${await this.notify.origin(tenantId, tx)}/system/backups`;
          const kind = r.sonuc === 'BASARILI' ? 'BACKUP_RESTORED' : 'BACKUP_RESTORE_FAILED';
          await this.notify.toStaff(tx, tenantId, owners, kind, { link }, { dedupe: `${kind}:${id}`, urgent: true, date: backupAt });
        }
        return true;
      });
      if (done) n++;
    }
    return n;
  }

  /** Yedek 26 saattir yok / son deneme hatalı veya disk dolu → gün içinde (08:00–22:00) günde bir kez uyarı. */
  async checkAlerts(now = new Date()): Promise<{ stale: boolean; disk: boolean }> {
    const out = { stale: false, disk: false };
    if (!this.backups.installed()) return out;
    const minutes = localParts(now).minutes;
    if (minutes < 8 * 60 || minutes >= 22 * 60) return out;
    const tenantId = await this.tenantId();
    if (!tenantId) return out;
    const day = istanbulDate(now);
    const stale = this.backups.isStale(now);
    const disk = this.backups.diskPercent();
    const last = this.backups.lastStatus().lastSuccessAt;
    const hours = last ? Math.floor((now.getTime() - Date.parse(last)) / 3600_000) : BACKUP_STALE_HOURS;

    const once = async (key: string, run: (tx: Tx) => Promise<void>) =>
      this.prisma.tx(tenantId, async (tx) => {
        const exists = await tx.auditLog.findFirst({ where: { action: 'system.backup_alert', entityType: 'backup', entityId: key }, select: { id: true } });
        if (exists) return false;
        await this.audit.log(tx, { tenantId, action: 'system.backup_alert', entityType: 'backup', entityId: key });
        await run(tx);
        return true;
      });
    const link = async (tx: Tx) => `${await this.notify.origin(tenantId, tx)}/system/backups`;

    if (stale) {
      out.stale = await once(`stale:${day}`, async (tx) => {
        const to = await this.recipients(tx);
        await notifyUsers(tx, tenantId, to, 'system.backup_failed', { url: '/system/backups', hours });
        await this.notify.toStaff(tx, tenantId, to, 'BACKUP_FAILED', { hours: String(hours), link: await link(tx) }, { dedupe: `BACKUP_FAILED:${day}`, urgent: false });
      });
    }
    if (disk !== null && disk >= DISK_ALERT_PERCENT) {
      out.disk = await once(`disk:${day}`, async (tx) => {
        const to = await this.recipients(tx);
        await notifyUsers(tx, tenantId, to, 'system.disk_full', { url: '/system/backups', percent: disk });
        await this.notify.toStaff(tx, tenantId, to, 'DISK_FULL', { percent: String(disk), link: await link(tx) }, { dedupe: `DISK_FULL:${day}`, urgent: false });
      });
    }
    return out;
  }

  /**
   * guvenlik-11 (24.12.2026 denetimi): aylık geri yükleme denemesi başarısızsa yedek yöneticilerine zil + SMS (aynı
   * deneme için bir kez; gece yarısı rahatsız etmemek için 08:00–22:00 arasında). 40 günden eski sonuç bildirilmez.
   */
  async checkRestoreTest(now = new Date()): Promise<boolean> {
    if (!this.backups.installed()) return false;
    const test = this.backups.restoreTest();
    if (!test || test.ok || now.getTime() - Date.parse(test.at) > 40 * 86_400_000) return false;
    const minutes = localParts(now).minutes;
    if (minutes < 8 * 60 || minutes >= 22 * 60) return false;
    const tenantId = await this.tenantId();
    if (!tenantId) return false;
    const key = `restore_test:${test.at}`;
    return this.prisma.tx(tenantId, async (tx) => {
      const exists = await tx.auditLog.findFirst({ where: { action: 'system.backup_test_failed', entityType: 'backup', entityId: key }, select: { id: true } });
      if (exists) return false;
      await this.audit.log(tx, { tenantId, action: 'system.backup_test_failed', entityType: 'backup', entityId: key, after: { backupId: test.backupId, at: test.at } });
      const to = await this.recipients(tx);
      await notifyUsers(tx, tenantId, to, 'system.backup_test_failed', { url: '/system/backups', backupId: test.backupId });
      const link = `${await this.notify.origin(tenantId, tx)}/system/backups`;
      await this.notify.toStaff(tx, tenantId, to, 'BACKUP_TEST_FAILED', { link }, { dedupe: `BACKUP_TEST_FAILED:${test.at}`, urgent: false });
      return true;
    });
  }

  /**
   * mimari-01 (24.12.2026 denetimi): sunucu dışı kopya tanımlı ama gönderilemiyorsa yedek yöneticilerine günde bir kez
   * zil bildirimi (08:00–22:00). Hedef tanımlı değilse uyarı gitmez (Yedekler sayfası "yok" diye gösterir).
   */
  async checkOffsite(now = new Date()): Promise<boolean> {
    if (!this.backups.installed()) return false;
    const o = this.backups.offsite(now);
    if (!o?.configured || !o.stale) return false;
    const minutes = localParts(now).minutes;
    if (minutes < 8 * 60 || minutes >= 22 * 60) return false;
    const tenantId = await this.tenantId();
    if (!tenantId) return false;
    const key = `offsite:${istanbulDate(now)}`;
    return this.prisma.tx(tenantId, async (tx) => {
      const exists = await tx.auditLog.findFirst({ where: { action: 'system.backup_copy_failed', entityType: 'backup', entityId: key }, select: { id: true } });
      if (exists) return false;
      await this.audit.log(tx, { tenantId, action: 'system.backup_copy_failed', entityType: 'backup', entityId: key, after: { lastCopyAt: o.lastCopyAt } });
      await notifyUsers(tx, tenantId, await this.recipients(tx), 'system.backup_copy_failed', { url: '/system/backups' });
      return true;
    });
  }
}

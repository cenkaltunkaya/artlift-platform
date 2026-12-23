import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { addDays, localParts, REPORT_DIGEST_TIME } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { PermissionService } from '../auth/permission.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { MessageService } from '../messaging/message.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { usersWithPermission } from '../contracts/common.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { DashboardService, type Compared } from './dashboard.service.js';
import { ReportExportService } from './report-export.service.js';
import { boundsOf, t, toDay } from './report-common.js';
import { registerJob, trackJob } from '../common/job-heartbeat.js';

export type ReportScanResult = {
  digests: number;
  stockSnapshots: number;
  fleetSnapshots: number;
  exportsRun: number;
  exportsExpired: number;
};

const [DIGEST_H, DIGEST_M] = REPORT_DIGEST_TIME.split(':').map(Number) as [number, number];

/**
 * Rapor taramaları (saatlik; testte kapalı, elle çağrılır):
 * - Haftalık yönetim özeti e-postası (B.10): pazartesi 08:30'dan sonra (Türkiye saati) bir kez; `report_digest`
 *   tekil anahtarı (firma, kişi, haftanın pazartesisi) ikinci gönderimi engeller. İçerik yalnız sayılar; ek yok.
 * - Ay başı özet tabloları (C.2): stok değeri (depo depo) ve asansör sayıları — yalnız geçmişle karşılaştırma için.
 * - Arka plan Excel işleri ve 7 günü dolan dosyaların silinmesi.
 */
@Injectable()
export class ReportScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Raporlar');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionService,
    private readonly settings: SettingsService,
    private readonly messages: MessageService,
    private readonly notify: ManagerNotifyService,
    private readonly dashboard: DashboardService,
    private readonly exports: ReportExportService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('reports', 30 * 60_000, 70_000);
    const run = () => void trackJob('reports', () => this.scan()).catch((e) => this.logger.error(e));
    setTimeout(run, 70_000).unref();
    this.timer = setInterval(run, 30 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async scan(now = new Date()): Promise<ReportScanResult> {
    const r: ReportScanResult = {
      digests: 0,
      stockSnapshots: 0,
      fleetSnapshots: 0,
      exportsRun: 0,
      exportsExpired: 0,
    };
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const t0 of tenants) {
      try {
        const s = await this.snapshots(t0.id, now);
        r.stockSnapshots += s.stock;
        r.fleetSnapshots += s.fleet;
        r.digests += await this.digest(t0.id, now);
      } catch (e) {
        this.logger.error(e);
      }
    }
    r.exportsRun = await this.exports.runJobs();
    r.exportsExpired = await this.exports.cleanup(now);
    return r;
  }

  /** Ayın ilk taramasında o ayın başlangıç değerleri (tekil anahtar: ikinci tarama yazmaz, yazılan değişmez). */
  async snapshots(tenantId: string, now = new Date()) {
    const month = toDay(`${localParts(now).date.slice(0, 7)}-01`);
    return this.prisma.tx(
      tenantId,
      async (tx) => {
        let stock = 0;
        let fleet = 0;
        if (!(await tx.stockValueSnapshot.count({ where: { month } }))) {
          const v = await this.dashboard.stockValue(tx);
          const res = await tx.stockValueSnapshot.createMany({
            data: v.depots.map((d) => ({ tenantId, month, depotId: d.id, value: d.value })),
            skipDuplicates: true,
          });
          stock = res.count;
        }
        if (!(await tx.monthlyFleetSnapshot.count({ where: { month } }))) {
          const c = await this.dashboard.fleetCounts(tx);
          const res = await tx.monthlyFleetSnapshot.createMany({
            data: [{ tenantId, month, ...c }],
            skipDuplicates: true,
          });
          fleet = res.count;
        }
        return { stock, fleet };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Haftalık özet. Dönen: kuyruğa yazılan e-posta sayısı (kişi kapattıysa/e-postası yoksa giden kutusunda atlanır). */
  async digest(tenantId: string, now = new Date()): Promise<number> {
    const p = localParts(now);
    if (p.weekday !== 0 || p.minutes < DIGEST_H * 60 + DIGEST_M) return 0;
    if (!(await this.settings.reportSettings(tenantId)).weeklyDigest) return 0;
    const periodKey = p.date;
    // Geçen hafta (pazartesi–pazar), bir önceki haftayla ve geçen yılın aynı haftasıyla karşılaştırılır.
    const range = boundsOf({ from: addDays(periodKey, -7), to: addDays(periodKey, -1) });

    const candidates = await this.prisma.tx(tenantId, async (tx) => {
      const ids = await usersWithPermission(tx, 'report.dashboard');
      const sent = new Set(
        (
          await tx.reportDigest.findMany({
            where: { periodKey, userId: { in: ids } },
            select: { userId: true },
          })
        ).map((d) => d.userId),
      );
      const users = await tx.user.findMany({
        where: {
          id: { in: ids.filter((id) => !sent.has(id)) },
          status: 'ACTIVE',
          archivedAt: null,
          email: { not: null },
        },
        select: { id: true, locale: true },
      });
      const out: { id: string; locale: string; auth: AuthContext }[] = [];
      for (const u of users) {
        const eff = await this.permissions.effective(tx, u.id);
        out.push({
          id: u.id,
          locale: u.locale,
          auth: {
            userId: u.id,
            tenantId,
            sessionId: '',
            permissions: eff.permissions,
            isOwner: eff.isOwner,
            mustChangePassword: false,
            twoFactorSetupRequired: false,
          },
        });
      }
      return out;
    });
    if (!candidates.length) return 0;
    const company = (await this.settings.get(tenantId)).companyName;
    const origin = await this.notify.origin(tenantId);

    let n = 0;
    for (const c of candidates) {
      const d = await this.dashboard.compute(c.auth, range);
      const params = this.digestParams(c.locale, company, range, d, `${origin}/reports/dashboard`);
      const queued = await this.prisma.tx(tenantId, async (tx) => {
        const ins = await tx.reportDigest.createMany({
          data: [{ tenantId, userId: c.id, periodKey }],
          skipDuplicates: true,
        });
        if (!ins.count) return false;
        const [r] = await this.messages.enqueue(tx, tenantId, {
          kind: 'REPORT_DIGEST',
          channels: ['EMAIL'],
          target: { type: 'USER', userId: c.id },
          params,
          ref: { type: 'report_digest', id: c.id },
          dedupe: `REPORT_DIGEST:${periodKey}`,
        });
        return r?.status === 'QUEUED';
      });
      if (queued) n++;
    }
    return n;
  }

  /** E-posta değişkenleri: yalnız sayılar ve karşılaştırma; kişi/cari adı, telefon yok. */
  private digestParams(
    L: string,
    company: string,
    range: { from: string; to: string },
    d: Awaited<ReturnType<DashboardService['compute']>>,
    link: string,
  ) {
    const loc = L === 'tr' ? 'tr' : 'en';
    const dash = '—';
    const money = (v: string | null | undefined) =>
      v === null || v === undefined ? dash : formatMoney(v, loc, 'TRY');
    const change = (v: number | null) => (v === null ? dash : `${v > 0 ? '+' : ''}${v}%`);
    const withCmp = <T extends string | number | null>(c: Compared<T>, f: (v: T | null) => string) =>
      `${f(c.value)} (${t(L, 'reports.digest.vsPrevious')}: ${change(c.changePrevious)})`;
    const pct = (v: number | null) => (v === null ? dash : `%${v}`);
    return {
      company,
      period: `${range.from} – ${range.to}`,
      revenue: d.money ? withCmp(d.money.revenue, (v) => money(v as string | null)) : dash,
      payments: d.money?.payments ? withCmp(d.money.payments, (v) => money(v as string | null)) : dash,
      openBalance: d.money ? money(d.money.openBalance.total) : dash,
      maintenanceRate: d.maintenance
        ? withCmp(d.maintenance.completionRate, (v) => pct(v as number | null))
        : dash,
      faults: d.faults ? withCmp(d.faults.opened, (v) => String(v ?? 0)) : dash,
      faultTimes: d.faults
        ? `${d.faults.arrival.avg ?? dash} / ${d.faults.resolution.avg ?? dash} ${t(L, 'reports.digest.minutes')}`
        : dash,
      pendingQuotes: d.quotes ? `${d.quotes.pending.count} · ${money(d.quotes.pending.amount)}` : dash,
      expiredLabels: d.inspections ? String(d.inspections.expired) : dash,
      staffCash: d.money ? money(d.money.staffCash.total) : dash,
      link,
    };
  }
}

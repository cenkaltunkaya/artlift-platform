import { HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  REPORT_EXPORT_BURST,
  REPORT_EXPORT_KEEP_DAYS,
  REPORT_EXPORT_KEYS,
  REPORT_EXPORT_MAX_ROWS,
  REPORT_EXPORT_SYNC_LIMIT,
  istanbulDate,
  istanbulDayStart,
  searchKey,
  type ExportHistoryQuery,
  type ReportExportKey,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { PermissionService } from '../auth/permission.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { buildWorkbook, type XlsxCell } from '../common/xlsx.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { assertCompanyUser } from '../staff/common.js';
import { FaultService } from '../faults/fault.service.js';
import { FaultStatsService } from '../faults/fault-stats.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { ContractService } from '../contracts/contract.service.js';
import { WorkOrderService } from '../work-orders/work-order.service.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { AccountService } from '../account/account.service.js';
import { PaymentService } from '../account/payment.service.js';
import { MaterialsService } from '../stock/materials.service.js';
import { StockService } from '../stock/stock.service.js';
import { AttendanceService } from '../staff/attendance.service.js';
import { StaffAccountService } from '../staff/staff-account.service.js';
import { ExpenseService } from '../staff/expense.service.js';
import { AssetService } from '../staff/asset.service.js';
import { LeaveService } from '../staff/leave.service.js';
import { AnalyticsService } from './analytics.service.js';
import { ProfitService } from './profit.service.js';
import {
  EXPORT_DEFS,
  visibleColumns,
  type ExportContext,
  type ExportDef,
  type ExportServices,
} from './export-defs.js';
import { fullName, label, requireAll, t } from './report-common.js';
import { registerJob, trackJob, tenantScanFailed } from '../common/job-heartbeat.js';

/** İndirme geçmişine giren işlemler (B.9). */
export const EXPORT_AUDIT_ACTIONS = ['report.export', 'report.pdf', 'report.download'] as const;
/** Sayfalama alanları Excel'de yok sayılır ("dosya ekranda gördüğünüzün tamamıdır"). */
const PAGING_KEYS = ['cursor', 'limit', 'offset'];
/** Dosya adı raporun dilindeki başlıktan: "Cari bakiyeleri" → cari-bakiyeleri (Türkçe harfsiz, boşluksuz). */
export const fileSlug = (title: string) =>
  searchKey(title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export interface ExportFile {
  kind: 'file';
  buffer: Buffer;
  fileName: string;
  rows: number;
}
export interface ExportQueued {
  kind: 'queued';
  id: string;
  status: 'QUEUED';
}

type Built = {
  buffer: Buffer;
  fileName: string;
  rows: number;
  hasCost: boolean;
  hasContact: boolean;
  personal: boolean;
};

/**
 * Ortak Excel dışa aktarma (B.6, C.2, C.3). Her rapor `export-defs.ts`'te tanımlı: modül izni + liste uç noktasının
 * süzgeç şeması + satır kaynağı (liste servis fonksiyonunun kendisi, sayfa sayfa) + sütunlar. Maliyet/iletişim
 * sütunları izne göre dosyadan tamamen çıkarılır. Satır sayısı `syncLimit`'i aşarsa dosya arka planda hazırlanır.
 */
/** Bir Excel işi bu süreden uzun RUNNING'de kalmışsa yarıda kesilmiş sayılır (tek API süreci; en büyük dosya dakikalar sürer). */
const STUCK_MS = 15 * 60_000;

@Injectable()
export class ReportExportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RaporAktarim');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** İstek içinde üretilecek en çok satır (testte küçültülür). */
  syncLimit = REPORT_EXPORT_SYNC_LIMIT;
  /** Arka plan işinde en çok satır. */
  maxRows = REPORT_EXPORT_MAX_ROWS;
  private readonly svc: ExportServices;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly permissions: PermissionService,
    faults: FaultService,
    faultStats: FaultStatsService,
    maintenance: MaintenanceService,
    quotes: QuoteService,
    contracts: ContractService,
    workOrders: WorkOrderService,
    inspections: InspectionService,
    account: AccountService,
    payments: PaymentService,
    materials: MaterialsService,
    stock: StockService,
    attendance: AttendanceService,
    advances: StaffAccountService,
    expenses: ExpenseService,
    assets: AssetService,
    leaves: LeaveService,
    analytics: AnalyticsService,
    profit: ProfitService,
  ) {
    this.svc = {
      prisma,
      faults,
      faultStats,
      maintenance,
      quotes,
      contracts,
      workOrders,
      inspections,
      account,
      payments,
      materials,
      stock,
      attendance,
      advances,
      expenses,
      assets,
      leaves,
      analytics,
      profit,
    };
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('report_exports', 30_000);
    const run = () => void trackJob('report_exports', () => this.tick()).catch((e) => this.logger.error(e));
    this.timer = setInterval(run, 30_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      await this.recoverStuck(now);
      await this.runJobs();
      await this.cleanup(now);
    } finally {
      this.running = false;
    }
  }

  definition(key: string): ExportDef {
    if (!(REPORT_EXPORT_KEYS as readonly string[]).includes(key)) throw Errors.notFound();
    return EXPORT_DEFS[key as ReportExportKey];
  }

  /** Yetki: şirket personeli + report.export + raporun modül izinleri (teknisyen/portal 403). */
  private authorize(auth: AuthContext, d: ExportDef) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.export', ...d.permissions]);
  }

  /** Ham sorgu → liste şemasıyla doğrulanmış süzgeç (sayfalama alanları atılır). */
  parseFilters(d: ExportDef, raw: Record<string, unknown>): Record<string, unknown> {
    const clean = Object.fromEntries(
      Object.entries(raw ?? {}).filter(([k, v]) => !PAGING_KEYS.includes(k) && v !== undefined && v !== ''),
    );
    const r = d.schema.safeParse(clean);
    if (!r.success) {
      const fields: Record<string, string> = {};
      for (const issue of r.error.issues)
        fields[issue.path.join('.') || '_'] = issue.message.startsWith('errors.')
          ? issue.message
          : 'errors.invalid';
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields });
    }
    const data = { ...(r.data as Record<string, unknown>) };
    for (const k of PAGING_KEYS) delete data[k];
    return data;
  }

  /** Kullanıcıya görünen süzgeçler (Bilgi sayfası ve kayıt): boş değerler atılır. */
  private shownFilters(raw: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(raw).filter(
        ([k, v]) =>
          !PAGING_KEYS.includes(k) &&
          v !== undefined &&
          v !== null &&
          v !== '' &&
          !(Array.isArray(v) && !v.length),
      ),
    );
  }

  async export(
    auth: AuthContext,
    key: string,
    raw: Record<string, unknown>,
    ip: string,
  ): Promise<ExportFile | ExportQueued> {
    const d = this.definition(key);
    this.authorize(auth, d);
    const filters = this.parseFilters(d, raw);
    const shown = this.shownFilters(raw);
    const user = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({
        where: { id: auth.userId },
        select: { firstName: true, lastName: true, locale: true },
      }),
    );
    const ctx: ExportContext = { auth, locale: user.locale, svc: this.svc };
    const rows = await d.rows(ctx, filters as never, this.syncLimit);

    if (rows.length > this.syncLimit) {
      const cols = visibleColumns(d, auth);
      const job = await this.prisma.tx(auth.tenantId, async (tx) => {
        const j = await tx.reportExport.create({
          data: {
            tenantId: auth.tenantId,
            userId: auth.userId,
            reportKey: d.key,
            filters: { parsed: filters, shown } as never,
            hasCost: cols.some((c) => c.cost),
            hasContact: cols.some((c) => c.contact),
          },
          select: { id: true },
        });
        await this.logExport(
          tx,
          auth,
          {
            report: d.key,
            filters: shown,
            rows: null,
            hasContact: cols.some((c) => c.contact),
            hasCost: cols.some((c) => c.cost),
            personal: d.personal || cols.some((c) => c.contact),
            async: true,
            exportId: j.id,
          },
          ip,
          user,
        );
        return j;
      });
      return { kind: 'queued', id: job.id, status: 'QUEUED' };
    }

    const built = this.build(d, ctx, rows, shown, user, new Date());
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.logExport(
        tx,
        auth,
        {
          report: d.key,
          filters: shown,
          rows: built.rows,
          hasContact: built.hasContact,
          hasCost: built.hasCost,
          personal: built.personal,
          async: false,
        },
        ip,
        user,
      ),
    );
    return { kind: 'file', buffer: built.buffer, fileName: built.fileName, rows: built.rows };
  }

  /** Dosyayı üretir: ilk sayfa veri, ikinci sayfa "Bilgi" (B.6, B.9). */
  private build(
    d: ExportDef,
    ctx: ExportContext,
    rows: unknown[],
    shown: Record<string, unknown>,
    user: { firstName: string; lastName: string },
    at: Date,
  ): Built {
    const L = ctx.locale;
    const cols = visibleColumns(d, ctx.auth);
    const header: XlsxCell[] = cols.map((c) => t(L, `reports.columns.${c.key}`));
    const data: XlsxCell[][] = rows.map((r) => cols.map((c) => c.value(r as never, ctx)));
    const hasCost = cols.some((c) => c.cost);
    const hasContact = cols.some((c) => c.contact);
    const personal = d.personal || hasContact;
    const title = t(L, d.titleKey?.(shown) ?? `reports.exports.${d.key}`);
    // Süzgeçler okunur adla (reports.filterKeys); bilinmeyen anahtar olduğu gibi kalır. Evet/hayır değerleri çevrilir.
    const value = (v: unknown, group?: string) => group ? label(L, group, String(v)) : (v === true || v === 'true' ? t(L, 'common.yes') : v === false || v === 'false' ? t(L, 'common.no') : String(v));
    const filterText = Object.entries(shown)
      .map(([k, v]) => `${label(L, 'reports.filterKeys', k)}: ${Array.isArray(v) ? v.map((x) => value(x, d.filterValues?.[k])).join(', ') : value(v, d.filterValues?.[k])}`)
      .join('\n');
    const info: XlsxCell[][] = [
      [t(L, 'reports.info.title'), ''],
      [t(L, 'reports.info.report'), title],
      [t(L, 'reports.info.filters'), filterText || t(L, 'reports.info.noFilters')],
      [t(L, 'reports.info.exportedBy'), fullName(user)],
      [t(L, 'reports.info.exportedAt'), { dt: at }],
      [t(L, 'reports.info.rows'), { n: String(rows.length) }],
      [t(L, 'reports.info.costColumns'), t(L, hasCost ? 'common.yes' : 'common.no')],
      [t(L, 'reports.info.contactColumns'), t(L, hasContact ? 'common.yes' : 'common.no')],
      ...(personal ? [[t(L, 'reports.info.personalNote'), ''] as XlsxCell[]] : []),
    ];
    const buffer = buildWorkbook([
      { name: title, rows: [header, ...data], widths: cols.map((c) => c.width ?? 14), filter: true },
      { name: t(L, 'reports.info.sheet'), rows: info, widths: [28, 60], header: false },
    ]);
    return {
      buffer,
      fileName: `${fileSlug(title) || d.key}_${istanbulDate(at)}.xlsx`,
      rows: rows.length,
      hasCost,
      hasContact,
      personal,
    };
  }

  /**
   * İndirme kaydı (kim, ne zaman, hangi rapor, süzgeçler, satır, kişisel/maliyet sütunu, IP; dosya içeriği yazılmaz)
   * ve "kısa sürede çok indirme" uyarısı: son 1 saatte 20'den fazla dışa aktarma → yetkiliye bir kez (24 saatte bir).
   */
  async logExport(
    tx: Tx,
    auth: AuthContext,
    after: Record<string, unknown>,
    ip: string,
    user?: { firstName: string; lastName: string },
    action = 'report.export',
  ) {
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: auth.userId,
      action,
      entityType: 'report',
      entityId: String(after.report),
      after,
      ip,
    });
    if (action === 'report.download') return;
    const since = new Date(Date.now() - 60 * 60_000);
    const count = await tx.auditLog.count({
      where: {
        userId: auth.userId,
        action: { in: ['report.export', 'report.pdf'] },
        createdAt: { gte: since },
      },
    });
    if (count <= REPORT_EXPORT_BURST) return;
    const alerted = await tx.auditLog.count({
      where: {
        action: 'report.export_alert',
        entityType: 'user',
        entityId: auth.userId,
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
      },
    });
    if (alerted) return;
    const who =
      user ??
      (await tx.user.findUniqueOrThrow({
        where: { id: auth.userId },
        select: { firstName: true, lastName: true },
      }));
    const recipients = await usersWithPermission(tx, 'report.audit_exports');
    await notifyUsers(tx, auth.tenantId, recipients, 'report.export_burst', {
      exportAlertUserId: auth.userId,
      name: fullName(who),
      count,
    });
    await this.audit.log(tx, {
      tenantId: auth.tenantId,
      userId: null,
      action: 'report.export_alert',
      entityType: 'user',
      entityId: auth.userId,
      after: { count, recipients: recipients.length },
    });
  }

  // ---------- arka plan işleri

  /**
   * mimari-05 (24.12.2026 denetimi): hazırlanırken sunucu yeniden başlarsa (yayın, çökme) iş RUNNING'de kalırdı.
   * `STUCK_MS`'den uzun süredir RUNNING olan iş bir kez yeniden sıraya alınır (`error = 'RETRY'` işaretiyle); ikinci kez
   * de yarıda kalırsa FAILED / INTERRUPTED olur (sunucuyu çökerten bir rapor sonsuz döngüye girmesin).
   * Dönen: sıraya alınan ve başarısız yapılan iş sayıları.
   */
  async recoverStuck(now = new Date(), stuckMs = STUCK_MS): Promise<{ requeued: number; failed: number }> {
    const out = { requeued: 0, failed: 0 };
    const before = new Date(now.getTime() - stuckMs);
    const tenants = await this.prisma.client.tenant.findMany({ select: { id: true } });
    for (const t0 of tenants) try {
      await this.prisma.tx(t0.id, async (tx) => {
        const stuck = { status: 'RUNNING', startedAt: { lt: before } };
        out.failed += (await tx.reportExport.updateMany({ where: { ...stuck, error: 'RETRY' }, data: { status: 'FAILED', error: 'INTERRUPTED', finishedAt: now } })).count;
        out.requeued += (await tx.reportExport.updateMany({ where: stuck, data: { status: 'QUEUED', error: 'RETRY', startedAt: null } })).count;
      });
    } catch (e) {
      tenantScanFailed('report_exports', t0.id, e);
    }
    if (out.requeued || out.failed) this.logger.warn(`Yarıda kalan Excel işleri: ${out.requeued} yeniden sıraya alındı, ${out.failed} başarısız yapıldı`);
    return out;
  }

  /** Kuyruktaki işleri üretir (tüm firmalar). Dönen: hazırlanan iş sayısı. */
  async runJobs(): Promise<number> {
    let done = 0;
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const t0 of tenants) try {
      for (;;) {
        const job = await this.prisma.tx(t0.id, async (tx) => {
          const [row] = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM report_export WHERE status = 'QUEUED' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
          if (!row) return null;
          return tx.reportExport.update({
            where: { id: row.id },
            data: { status: 'RUNNING', startedAt: new Date() },
          });
        });
        if (!job) break;
        await this.runJob(t0.id, job);
        done++;
      }
    } catch (e) {
      tenantScanFailed('report_exports', t0.id, e);
    }
    return done;
  }

  private async runJob(
    tenantId: string,
    job: { id: string; userId: string; reportKey: string; filters: unknown },
  ) {
    try {
      const { auth, user } = await this.prisma.tx(tenantId, async (tx) => {
        const u = await tx.user.findUniqueOrThrow({
          where: { id: job.userId },
          select: { firstName: true, lastName: true, locale: true, status: true, archivedAt: true },
        });
        const eff = await this.permissions.effective(tx, job.userId);
        const a: AuthContext = {
          userId: job.userId,
          tenantId,
          sessionId: '',
          permissions: eff.permissions,
          isOwner: eff.isOwner,
          mustChangePassword: false,
          twoFactorSetupRequired: false,
        };
        return { auth: a, user: u };
      });
      if (user.status !== 'ACTIVE' || user.archivedAt) throw Errors.forbidden();
      const d = this.definition(job.reportKey);
      // Yetki iş sırasında yeniden denetlenir (kişinin yetkisi bu arada alınmış olabilir).
      this.authorize(auth, d);
      const f = job.filters as { parsed: Record<string, unknown>; shown: Record<string, unknown> };
      const ctx: ExportContext = { auth, locale: user.locale, svc: this.svc };
      const rows = await d.rows(ctx, f.parsed as never, this.maxRows);
      if (rows.length > this.maxRows) throw Errors.badRequest('REPORT_TOO_LARGE');
      const now = new Date();
      const built = this.build(d, ctx, rows, f.shown, user, now);
      const fileKey = `${tenantId}/report-exports/${job.id}.xlsx`;
      await this.storage.put(fileKey, built.buffer);
      await this.prisma.tx(tenantId, async (tx) => {
        await tx.reportExport.update({
          where: { id: job.id },
          data: {
            status: 'READY',
            error: '',
            rowCount: built.rows,
            hasCost: built.hasCost,
            hasContact: built.hasContact,
            fileKey,
            fileName: built.fileName,
            finishedAt: now,
            expiresAt: new Date(now.getTime() + REPORT_EXPORT_KEEP_DAYS * 86_400_000),
          },
        });
        await notifyUsers(tx, tenantId, [job.userId], 'report.export_ready', {
          reportExportId: job.id,
          report: job.reportKey,
        });
      });
    } catch (e) {
      const code = e instanceof AppError ? e.code : 'FAILED';
      if (!(e instanceof AppError)) this.logger.error(e);
      await this.prisma.tx(tenantId, (tx) =>
        tx.reportExport.update({
          where: { id: job.id },
          data: { status: 'FAILED', error: code, finishedAt: new Date() },
        }),
      );
    }
  }

  /** 7 günü dolan dosyaları siler; kayıt EXPIRED olarak kalır (silinmez). */
  async cleanup(now = new Date()): Promise<number> {
    let n = 0;
    const tenants = await this.prisma.client.tenant.findMany({ select: { id: true } });
    for (const t0 of tenants) try {
      const due = await this.prisma.tx(t0.id, (tx) =>
        tx.reportExport.findMany({
          where: { status: 'READY', expiresAt: { lte: now } },
          select: { id: true, fileKey: true },
        }),
      );
      for (const j of due) {
        if (j.fileKey) await this.storage.remove(j.fileKey);
        await this.prisma.tx(t0.id, (tx) =>
          tx.reportExport.update({ where: { id: j.id }, data: { status: 'EXPIRED', fileKey: null } }),
        );
        n++;
      }
    } catch (e) {
      tenantScanFailed('report_exports', t0.id, e);
    }
    return n;
  }

  /** Kişinin kendi dışa aktarma işleri (son 50). */
  async myJobs(auth: AuthContext) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.export']);
    const now = new Date();
    const rows = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.reportExport.findMany({
        where: { userId: auth.userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          reportKey: true,
          status: true,
          rowCount: true,
          fileName: true,
          error: true,
          expiresAt: true,
          createdAt: true,
          finishedAt: true,
          downloadedAt: true,
        },
      }),
    );
    return {
      items: rows.map((r) => ({
        ...r,
        status: r.status === 'READY' && r.expiresAt && r.expiresAt <= now ? 'EXPIRED' : r.status,
      })),
    };
  }

  /** Hazırlanan dosyayı indirir (yalnız işi başlatan kişi; süre dolduysa 410). */
  async download(auth: AuthContext, id: string, ip: string) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.export']);
    const now = new Date();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const j = await tx.reportExport.findFirst({ where: { id, userId: auth.userId } });
      if (!j) throw Errors.notFound();
      const d = this.definition(j.reportKey);
      requireAll(auth, d.permissions);
      if (j.status === 'EXPIRED' || (j.status === 'READY' && j.expiresAt && j.expiresAt <= now))
        throw new AppError(HttpStatus.GONE, 'REPORT_EXPORT_EXPIRED');
      if (j.status !== 'READY' || !j.fileKey) throw Errors.conflict('REPORT_EXPORT_NOT_READY');
      await tx.reportExport.update({ where: { id }, data: { downloadedAt: now } });
      const f = j.filters as { shown?: Record<string, unknown> };
      await this.logExport(
        tx,
        auth,
        {
          report: j.reportKey,
          filters: f.shown ?? {},
          rows: j.rowCount,
          hasContact: j.hasContact,
          hasCost: j.hasCost,
          personal: d.personal || j.hasContact,
          exportId: j.id,
        },
        ip,
        undefined,
        'report.download',
      );
      return { stream: this.storage.read(j.fileKey), fileName: j.fileName ?? `${j.reportKey}.xlsx` };
    });
  }

  /** İndirme geçmişi (B.9): yalnız `report.audit_exports`. */
  async history(auth: AuthContext, q: ExportHistoryQuery) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.audit_exports']);
    const limit = q.limit;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where = {
        action: { in: [...EXPORT_AUDIT_ACTIONS] },
        ...(q.userId ? { userId: q.userId } : {}),
        ...(q.report ? { entityType: 'report', entityId: q.report } : {}),
        ...(q.from || q.to
          ? {
              createdAt: {
                ...(q.from ? { gte: istanbulDayStart(q.from) } : {}),
                ...(q.to ? { lt: new Date(istanbulDayStart(q.to).getTime() + 86_400_000) } : {}),
              },
            }
          : {}),
      };
      const rows = await tx.auditLog.findMany({
        where: q.cursor ? { AND: [where, { id: { lt: q.cursor } }] } : where,
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      const users = new Map(
        (
          await tx.user.findMany({
            where: { id: { in: [...new Set(page.map((r) => r.userId).filter((x): x is string => !!x))] } },
            select: { id: true, firstName: true, lastName: true },
          })
        ).map((u) => [u.id, u]),
      );
      return {
        items: page.map((r) => {
          const a = (r.after ?? {}) as Record<string, unknown>;
          return {
            id: r.id,
            at: r.createdAt,
            action: r.action,
            user: r.userId ? (users.get(r.userId) ?? null) : null,
            report: r.entityId,
            format: r.action === 'report.pdf' ? 'pdf' : 'xlsx',
            filters: a.filters ?? {},
            rows: a.rows ?? null,
            personal: a.personal ?? false,
            hasContact: a.hasContact ?? false,
            hasCost: a.hasCost ?? false,
            async: a.async ?? false,
            ip: r.ip,
          };
        }),
        nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
      };
    });
  }
}

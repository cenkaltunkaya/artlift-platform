import { Inject, Injectable, Logger } from '@nestjs/common';
import { readdirSync, statfsSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  BACKUP_STALE_HOURS,
  compareVersions,
  DIAGNOSTIC_CHECKS,
  DIAGNOSTIC_FIX_LIMIT,
  DIAGNOSTIC_FIX_WITH_IDS,
  DIAGNOSTIC_FIXES,
  DIAGNOSTIC_ITEM_LIMIT,
  DIAGNOSTIC_SECTIONS,
  DIAGNOSTIC_STATEMENT_TIMEOUT_MS,
  DISK_ALERT_PERCENT,
  istanbulDate,
  maskPhone,
  MESSAGE_MAX_ATTEMPTS,
  OPEN_FAULT_STATUSES,
  periodOf,
  type DiagnosticCheckKey,
  type DiagnosticFixKey,
  type DiagnosticFixPreview,
  type DiagnosticFixResult,
  type DiagnosticItem,
  type DiagnosticResult,
  type DiagnosticScan,
  type DiagnosticSection,
  type DiagnosticSkipReason,
  type DiagnosticStatus,
} from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { productionSafetyProblems } from '../config/safety.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { jobBeats, jobHealth } from '../common/job-heartbeat.js';
import { SMS_PROVIDER, type SmsProvider } from '../auth/sms/sms.provider.js';
import { EMAIL_PROVIDER, PUSH_PROVIDER, type EmailProvider, type PushProvider } from '../messaging/providers.js';
import { MOBILE_PUSH_PROVIDER, type MobilePushProvider } from '../messaging/mobile-push.js';
import { MessageService } from '../messaging/message.service.js';
import { MessageWorker } from '../messaging/message.worker.js';
import { ContractService } from '../contracts/contract.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { periodDate } from '../maintenance/scope.js';
import { BackupService } from './backup.service.js';

/** Kontrolün döndürdüğü kısım (anahtar, bölüm, süre ve düzeltme bilgisini çalıştırıcı ekler). */
interface Outcome {
  status: DiagnosticStatus;
  count?: number;
  params?: Record<string, string | number>;
  items?: DiagnosticItem[];
  link?: string | null;
}

class Skip extends Error {
  constructor(readonly reason: DiagnosticSkipReason) {
    super(reason);
  }
}

const OPEN = [...OPEN_FAULT_STATUSES];
const OPEN_WO = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;
/** Kişi artık çalışmıyor: arşivde veya pasif. */
const GONE = { OR: [{ archivedAt: { not: null } }, { status: 'INACTIVE' as const }] };
const DAY = 86_400_000;

const fullName = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : '');
const item = (id: string, title: string, href: string | null, sub: string | null = null, params: Record<string, string | number> | null = null): DiagnosticItem => ({ id, title, sub, href, params });
const maskEmail = (e: string) => {
  const [local = '', domain = ''] = e.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
};
const maskTo = (channel: string, to: string) => (channel === 'EMAIL' ? maskEmail(to) : to.startsWith('+') ? maskPhone(to) : to.slice(0, 8));
const statusOf = (n: number, bad: DiagnosticStatus = 'WARN'): DiagnosticStatus => (n > 0 ? bad : 'OK');

/**
 * Sorunları tara (21.12.2026 Cenk isteği; gereksinimler "Sorunları tara", mimari 15.10).
 * - Yalnız okur. Her kontrol kendi işleminde, firma bağlamında (RLS) ve sorgu başına 5 sn sınırıyla çalışır; kontroller
 *   sırayla yürür (aynı anda tek sorgu). Tüm sunucuda aynı anda tek tarama (ikinci istek 409 DIAGNOSTICS_BUSY).
 * - Sunucu bölümü (veritabanı, disk, bellek, yedek, zamanlanmış işler, SMS sağlayıcısı) yalnız `system.backup` iznine
 *   (yalnız ana firmada etkin) açıktır; diğer bölümler firmanın kendi verisidir.
 * - "Düzelt" yalnız DIAGNOSTIC_FIXES'teki güvenli işlemler; işlem geçmişine `system.diagnostic_fix` yazılır.
 *   Para/stok verisini değiştiren düzeltme yoktur: o kontroller yalnız açıklama ve ilgili ekrana bağlantı verir.
 */
@Injectable()
export class DiagnosticsService {
  private readonly logger = new Logger('Sorun giderme');
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly backups: BackupService,
    private readonly settings: SettingsService,
    private readonly messages: MessageService,
    private readonly worker: MessageWorker,
    private readonly contracts: ContractService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
    @Inject(MOBILE_PUSH_PROVIDER) private readonly mobilePush: MobilePushProvider,
  ) {}

  serverAllowed(auth: AuthContext) {
    return auth.permissions.has('system.backup');
  }

  /** Aynı anda tek tarama/düzeltme (sunucu yorulmasın, iki düzeltme çakışmasın). */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw Errors.conflict('DIAGNOSTICS_BUSY');
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  /** Sorgu süre sınırlı, firma bağlamında salt okuma işlemi. */
  private read<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(DIAGNOSTIC_STATEMENT_TIMEOUT_MS)}, true), set_config('transaction_read_only', 'on', true)`;
        return fn(tx);
      },
      { timeoutMs: DIAGNOSTIC_STATEMENT_TIMEOUT_MS * 3 },
    );
  }

  scan(auth: AuthContext, sections?: DiagnosticSection[]): Promise<DiagnosticScan> {
    return this.exclusive(async () => {
      const started = Date.now();
      const serverAllowed = this.serverAllowed(auth);
      const wanted = (sections?.length ? DIAGNOSTIC_SECTIONS.filter((s) => sections.includes(s)) : [...DIAGNOSTIC_SECTIONS]).filter((s) => s !== 'server' || serverAllowed);
      const results: DiagnosticResult[] = [];
      for (const s of wanted) for (const c of DIAGNOSTIC_CHECKS[s]) results.push(await this.runCheck(auth, `${s}.${c}` as DiagnosticCheckKey));
      const count = (st: DiagnosticStatus) => results.filter((r) => r.status === st).length;
      return {
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        sections: wanted,
        serverAllowed,
        summary: { ok: count('OK'), warn: count('WARN'), error: count('ERROR'), skipped: count('SKIPPED') },
        results,
      };
    });
  }

  private canFix(auth: AuthContext, key: DiagnosticCheckKey): key is DiagnosticFixKey {
    const need = (DIAGNOSTIC_FIXES as Record<string, string>)[key];
    return !!need && auth.permissions.has(need) && !auth.viewAs;
  }

  private async runCheck(auth: AuthContext, key: DiagnosticCheckKey): Promise<DiagnosticResult> {
    const started = Date.now();
    const section = key.split('.')[0] as DiagnosticSection;
    let o: Outcome;
    try {
      o = await this.check(auth, key);
    } catch (e) {
      const reason: DiagnosticSkipReason = e instanceof Skip ? e.reason : /statement timeout|canceling statement|Transaction already closed|timed out/i.test(String((e as Error)?.message)) ? 'TIMEOUT' : 'FAILED';
      if (!(e instanceof Skip)) this.logger.warn(`${key}: ${(e as Error)?.message?.slice(0, 200)}`);
      o = { status: 'SKIPPED', params: { reason } };
    }
    const items = (o.items ?? []).slice(0, DIAGNOSTIC_ITEM_LIMIT);
    return {
      key,
      section,
      status: o.status,
      count: o.count ?? 0,
      params: o.params ?? {},
      items,
      link: o.link ?? null,
      fixable: (o.status === 'WARN' || o.status === 'ERROR') && this.canFix(auth, key),
      durationMs: Date.now() - started,
    };
  }

  private check(auth: AuthContext, key: DiagnosticCheckKey): Promise<Outcome> {
    switch (key) {
      case 'server.database':
        return this.database(auth);
      case 'server.migrations':
        return this.migrations(auth);
      case 'server.disk':
        return Promise.resolve(this.disk());
      case 'server.memory':
        return Promise.resolve(this.memory());
      case 'server.backup':
        return Promise.resolve(this.backup());
      case 'server.jobs':
        return Promise.resolve(this.jobs());
      case 'server.sms_provider':
        return this.smsProvider();
      case 'server.safety':
        return Promise.resolve(this.safety());
      case 'faults.archived_assignee':
        return this.read(auth, (tx) => this.archivedAssignee(tx));
      case 'faults.archived_elevator':
        return this.read(auth, (tx) => this.archivedElevator(tx));
      case 'faults.run_state':
        return this.read(auth, (tx) => this.runState(tx));
      case 'faults.workorder_archived':
        return this.read(auth, (tx) => this.workOrderArchived(tx));
      case 'maintenance.archived_technician':
        return this.read(auth, (tx) => this.archivedTechnician(tx));
      case 'maintenance.no_technician':
        return this.read(auth, (tx) => this.noTechnician(tx));
      case 'maintenance.contract_scan_late':
        return this.read(auth, (tx) => this.contractScanLate(tx));
      case 'maintenance.contract_ended':
        return this.read(auth, (tx) => this.contractEnded(tx));
      case 'maintenance.location_missing':
        return this.read(auth, (tx) => this.locationMissing(tx));
      case 'stock.balance_mismatch':
        return this.read(auth, (tx) => this.balanceMismatch(tx));
      case 'stock.negative':
        return this.negativeStock(auth);
      case 'finance.payment_entry':
        return this.read(auth, (tx) => this.paymentEntry(tx));
      case 'finance.allocation_over':
        return this.read(auth, (tx) => this.allocationOver(tx));
      case 'notifications.outbox_stuck':
        return this.read(auth, (tx) => this.outboxStuck(tx));
      case 'notifications.failed':
        return this.read(auth, (tx) => this.failedMessages(tx));
      case 'notifications.email':
        return this.read(auth, (tx) => this.emailConfig(tx));
      case 'notifications.push':
        return Promise.resolve(this.pushConfig());
      case 'users.orphan_sessions':
        return this.read(auth, (tx) => this.orphanSessions(tx));
      case 'users.owner_2fa':
        return this.read(auth, (tx) => this.owner2fa(tx, auth));
      case 'users.app_versions':
        return this.read(auth, (tx) => this.appVersions(tx));
    }
  }

  // ---------------- Sunucu ----------------

  private async database(auth: AuthContext): Promise<Outcome> {
    return this.read(auth, async (tx) => {
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        await tx.$queryRaw`SELECT 1`;
        times.push(performance.now() - t);
      }
      const ms = Math.round(times.sort((a, b) => a - b)[1]!);
      const [c] = await tx.$queryRaw<{ n: number; max: number }[]>`
        SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS n,
               current_setting('max_connections')::int AS max`;
      const pct = c ? Math.round((c.n / c.max) * 100) : 0;
      const status: DiagnosticStatus = ms > 1000 || pct >= 90 ? 'ERROR' : ms > 100 || pct >= 70 ? 'WARN' : 'OK';
      return { status, params: { ms, connections: c?.n ?? 0, max: c?.max ?? 0 } };
    });
  }

  /** Programla gelen migration klasörleri ↔ veritabanında uygulananlar. */
  private async migrations(auth: AuthContext): Promise<Outcome> {
    let shipped: string[];
    try {
      shipped = readdirSync(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      throw new Skip('NOT_MEASURABLE');
    }
    let rows: { name: string; finished: boolean; rolledBack: boolean }[];
    try {
      rows = await this.read(auth, (tx) =>
        tx.$queryRaw<{ name: string; finished: boolean; rolledBack: boolean }[]>`
          SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM "_prisma_migrations"`,
      );
    } catch {
      throw new Skip('NOT_MEASURABLE');
    }
    const applied = new Set(rows.filter((r) => r.finished && !r.rolledBack).map((r) => r.name));
    const failed = rows.filter((r) => !r.finished && !r.rolledBack).map((r) => r.name);
    const pending = shipped.filter((n) => !applied.has(n));
    const newer = [...applied].filter((n) => !shipped.includes(n));
    const items = [...failed.map((n) => item(n, n, null, 'FAILED')), ...pending.map((n) => item(n, n, null, 'PENDING')), ...newer.map((n) => item(n, n, null, 'NEWER'))];
    const status: DiagnosticStatus = failed.length || pending.length ? 'ERROR' : newer.length ? 'WARN' : 'OK';
    return { status, count: items.length, items, params: { applied: applied.size, pending: pending.length, failed: failed.length, newer: newer.length } };
  }

  private disk(): Outcome {
    let percent: number | null = null;
    let freeGb: number | null = null;
    try {
      const s = statfsSync(this.env.STORAGE_DIR);
      if (s.blocks > 0) {
        percent = Math.round((1 - s.bavail / s.blocks) * 100);
        freeGb = Math.round(((s.bavail * s.bsize) / 1024 ** 3) * 10) / 10;
      }
    } catch {
      /* dizin yoksa yedek betiğinin ölçümüne bakılır */
    }
    percent ??= this.backups.diskPercent();
    if (percent === null) throw new Skip('NOT_MEASURABLE');
    const status: DiagnosticStatus = percent >= DISK_ALERT_PERCENT ? 'ERROR' : percent >= DISK_ALERT_PERCENT - 10 ? 'WARN' : 'OK';
    return { status, params: { percent, free: freeGb ?? '-' }, link: '/system/backups' };
  }

  private memory(): Outcome {
    const total = totalmem();
    const free = freemem();
    if (!total) throw new Skip('NOT_MEASURABLE');
    const freePct = Math.round((free / total) * 100);
    const status: DiagnosticStatus = freePct < 5 ? 'ERROR' : freePct < 10 ? 'WARN' : 'OK';
    return {
      status,
      params: { freePercent: freePct, freeMb: Math.round(free / 1024 ** 2), totalMb: Math.round(total / 1024 ** 2), apiMb: Math.round(process.memoryUsage().rss / 1024 ** 2) },
    };
  }

  private backup(now = new Date()): Outcome {
    if (!this.backups.installed()) throw new Skip('NOT_INSTALLED');
    const o = this.backups.overview(now);
    const nightly = o.backups.find((b) => b.kind === 'gece') ?? null;
    const last = o.lastSuccessAt ?? nightly?.createdAt ?? null;
    const hours = last ? Math.floor((now.getTime() - Date.parse(last)) / 3600_000) : BACKUP_STALE_HOURS;
    const params = { hours, at: last ?? '-', verified: nightly?.verified ? 1 : 0 };
    if (o.lastAttemptOk === false || o.stale) return { status: 'ERROR', params: { ...params, failed: o.lastAttemptOk === false ? 1 : 0 }, link: '/system/backups' };
    if (!nightly?.verified) return { status: 'WARN', params: { ...params, failed: 0 }, link: '/system/backups' };
    return { status: 'OK', params: { ...params, failed: 0 }, link: '/system/backups' };
  }

  private jobs(now = Date.now()): Outcome {
    const beats = jobBeats();
    if (!beats.length) throw new Skip('NO_JOBS');
    const bad = beats.map((j) => ({ j, h: jobHealth(j, now) })).filter((x) => x.h !== 'OK' && x.h !== 'WAITING');
    const items = bad.map(({ j, h }) =>
      item(j.name, j.name, null, h, { minutes: j.lastStartAt ? Math.round((now - j.lastStartAt) / 60_000) : Math.round((now - j.registeredAt) / 60_000) }),
    );
    const stuck = bad.some((x) => x.h === 'LATE' || x.h === 'STUCK');
    return { status: bad.length ? (stuck ? 'ERROR' : 'WARN') : 'OK', count: bad.length, items, params: { total: beats.length } };
  }

  private async smsProvider(): Promise<Outcome> {
    if (this.sms.name === 'console') return { status: this.env.NODE_ENV === 'production' ? 'ERROR' : 'WARN', params: { provider: 'console', balance: '-' }, link: '/settings' };
    const balance = this.sms.balance ? await this.sms.balance() : null;
    if (balance === null) return { status: 'WARN', params: { provider: this.sms.name, balance: '-' }, link: '/messages' };
    const n = Number(balance);
    return { status: n < 20 ? 'ERROR' : n < 200 ? 'WARN' : 'OK', params: { provider: this.sms.name, balance: Math.floor(n) }, link: '/messages' };
  }

  /** guvenlik-28: canlıda korumaları kapatan ayarlar. Canlı dışında (geliştirme/test) her zaman "OK". */
  private safety(): Outcome {
    const problems = productionSafetyProblems(this.env);
    if (!problems.length) return { status: 'OK' };
    return { status: 'ERROR', count: problems.length, params: { list: problems.join(', ') }, items: problems.map((p) => item(p, p, null, null)) };
  }

  // ---------------- Arıza ve iş emirleri ----------------

  private async archivedAssignee(tx: Tx): Promise<Outcome> {
    const where = { deletedAt: null, status: { in: OPEN }, assignee: GONE };
    const [count, rows] = await Promise.all([
      tx.fault.count({ where }),
      tx.fault.findMany({
        where,
        select: { id: true, number: true, elevator: { select: { code: true, name: true } }, assignee: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: 'asc' },
        take: DIAGNOSTIC_ITEM_LIMIT,
      }),
    ]);
    return { status: statusOf(count, 'ERROR'), count, items: rows.map((f) => item(f.id, `${f.number} · ${f.elevator.code} ${f.elevator.name}`, `/faults/${f.id}`, fullName(f.assignee))) };
  }

  private async archivedElevator(tx: Tx): Promise<Outcome> {
    const where = { deletedAt: null, status: { in: OPEN }, elevator: { archivedAt: { not: null } } };
    const [count, rows] = await Promise.all([
      tx.fault.count({ where }),
      tx.fault.findMany({ where, select: { id: true, number: true, elevator: { select: { code: true, name: true } } }, orderBy: { createdAt: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((f) => item(f.id, `${f.number} · ${f.elevator.code} ${f.elevator.name}`, `/faults/${f.id}`)) };
  }

  /** "Çalışmıyor" görünen ama açık arızası olmayan asansör (kırmızı etiket / servis dışı da olabilir: yalnız uyarı). */
  private async runState(tx: Tx): Promise<Outcome> {
    const where = { archivedAt: null, runState: 'NOT_WORKING' as const, faults: { none: { deletedAt: null, status: { in: OPEN } } } };
    const [count, rows] = await Promise.all([
      tx.elevator.count({ where }),
      tx.elevator.findMany({ where, select: { id: true, code: true, name: true, building: { select: { name: true } } }, orderBy: { code: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((e) => item(e.id, `${e.code} ${e.name}`, `/elevators/${e.id}`, e.building.name)) };
  }

  private async workOrderArchived(tx: Tx): Promise<Outcome> {
    const where = { deletedAt: null, status: { in: [...OPEN_WO] }, OR: [{ responsible: GONE }, { members: { some: { removedAt: null, user: GONE } } }] };
    const [count, rows] = await Promise.all([
      tx.workOrder.count({ where }),
      tx.workOrder.findMany({
        where,
        select: {
          id: true,
          number: true,
          title: true,
          responsible: { select: { firstName: true, lastName: true, archivedAt: true, status: true } },
          members: { where: { removedAt: null, user: GONE }, select: { user: { select: { firstName: true, lastName: true } } } },
        },
        orderBy: { createdAt: 'asc' },
        take: DIAGNOSTIC_ITEM_LIMIT,
      }),
    ]);
    return {
      status: statusOf(count, 'ERROR'),
      count,
      items: rows.map((w) => {
        const gone = [...(w.responsible && (w.responsible.archivedAt || w.responsible.status === 'INACTIVE') ? [w.responsible] : []), ...w.members.map((m) => m.user)];
        return item(w.id, w.title ? `${w.number} · ${w.title}` : w.number, `/work-orders/${w.id}`, [...new Set(gone.map(fullName))].join(', '));
      }),
    };
  }

  // ---------------- Bakım ve sözleşme ----------------

  private activeElevator() {
    return { archivedAt: null, lifecycle: 'ACTIVE' as const, building: { archivedAt: null, customer: { status: 'ACTIVE' as const, archivedAt: null } } };
  }

  private async archivedTechnician(tx: Tx): Promise<Outcome> {
    const where = { ...this.activeElevator(), OR: [{ maintenanceTechnician: GONE }, { faultTechnician: GONE }] };
    const [count, rows] = await Promise.all([
      tx.elevator.count({ where }),
      tx.elevator.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          maintenanceTechnician: { select: { firstName: true, lastName: true, archivedAt: true, status: true } },
          faultTechnician: { select: { firstName: true, lastName: true, archivedAt: true, status: true } },
        },
        orderBy: { code: 'asc' },
        take: DIAGNOSTIC_ITEM_LIMIT,
      }),
    ]);
    const gone = (u: { archivedAt: Date | null; status: string } | null) => !!u && (!!u.archivedAt || u.status === 'INACTIVE');
    return {
      status: statusOf(count, 'ERROR'),
      count,
      items: rows.map((e) => {
        const names = [e.maintenanceTechnician, e.faultTechnician].filter((u) => gone(u)).map((u) => fullName(u));
        return item(e.id, `${e.code} ${e.name}`, `/elevators/${e.id}`, [...new Set(names)].join(', '));
      }),
    };
  }

  private async noTechnician(tx: Tx): Promise<Outcome> {
    const where = { ...this.activeElevator(), maintenanceTechnicianId: null };
    const [count, rows] = await Promise.all([
      tx.elevator.count({ where }),
      tx.elevator.findMany({ where, select: { id: true, code: true, name: true, building: { select: { name: true } } }, orderBy: { code: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((e) => item(e.id, `${e.code} ${e.name}`, `/elevators/${e.id}`, e.building.name)), link: '/elevators' };
  }

  /** Bitişi dünden önce olan "Aktif" sözleşme: günlük tarama çalışmamış (uzatma / süre dolumu yapılmamış). */
  private contractScanWhere(now = new Date()) {
    const yesterday = new Date(`${istanbulDate(new Date(now.getTime() - DAY))}T00:00:00Z`);
    return { status: 'ACTIVE' as const, endDate: { lt: yesterday } };
  }

  private async contractScanLate(tx: Tx): Promise<Outcome> {
    const where = this.contractScanWhere();
    const [count, rows] = await Promise.all([
      tx.contract.count({ where }),
      tx.contract.findMany({ where, select: { id: true, number: true, endDate: true, customer: { select: { name: true } } }, orderBy: { endDate: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return {
      status: statusOf(count, 'ERROR'),
      count,
      items: rows.map((c) => item(c.id, `${c.number} · ${c.customer.name}`, `/contracts/${c.id}`, null, { endDate: c.endDate.toISOString().slice(0, 10) })),
    };
  }

  /** Bu ayın bakım listesinde olan, daha önce sözleşmesi olmuş ama şu an etkin sözleşmesi olmayan asansör. */
  private async contractEnded(tx: Tx): Promise<Outcome> {
    const period = periodDate(periodOf(new Date()));
    const where = {
      ...this.activeElevator(),
      maintenances: { some: { period, deletedAt: null } },
      contractElevators: { some: { contract: { status: { in: ['EXPIRED' as const, 'TERMINATED' as const] } } }, none: { active: true, contract: { status: 'ACTIVE' as const } } },
    };
    const [count, rows] = await Promise.all([
      tx.elevator.count({ where }),
      tx.elevator.findMany({ where, select: { id: true, code: true, name: true, building: { select: { name: true } } }, orderBy: { code: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((e) => item(e.id, `${e.code} ${e.name}`, `/elevators/${e.id}`, e.building.name)), link: '/contracts/uncovered' };
  }

  private async locationMissing(tx: Tx): Promise<Outcome> {
    const where = {
      archivedAt: null,
      customer: { status: 'ACTIVE' as const, archivedAt: null },
      OR: [{ latitude: null }, { longitude: null }],
      elevators: { some: { archivedAt: null, lifecycle: 'ACTIVE' as const } },
    };
    const [count, rows] = await Promise.all([
      tx.building.count({ where }),
      tx.building.findMany({ where, select: { id: true, name: true, customer: { select: { name: true } } }, orderBy: { name: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((b) => item(b.id, b.name, `/buildings/${b.id}`, b.customer.name)) };
  }

  // ---------------- Stok (yalnız açıklama; düzeltme yok) ----------------

  /** Depo bakiyesi ↔ hareket satırlarının toplamı (silinen ve ters kayıtlar dahil: ikisi birbirini götürür). */
  private async balanceMismatch(tx: Tx): Promise<Outcome> {
    const rows = await tx.$queryRaw<{ id: string; material_id: string; code: string; name: string; depot: string; q: string; s: string; total: number }[]>`
      WITH sums AS (SELECT material_id, depot_id, SUM(quantity) AS s FROM stock_movement_line GROUP BY material_id, depot_id),
      bad AS (
        SELECT b.id, b.material_id, b.depot_id, b.quantity AS q, COALESCE(s.s, 0) AS s
        FROM stock_balance b LEFT JOIN sums s ON s.material_id = b.material_id AND s.depot_id = b.depot_id
        WHERE b.quantity <> COALESCE(s.s, 0)
        UNION ALL
        SELECT NULL, s.material_id, s.depot_id, 0, s.s FROM sums s
        WHERE s.s <> 0 AND NOT EXISTS (SELECT 1 FROM stock_balance b WHERE b.material_id = s.material_id AND b.depot_id = s.depot_id)
      )
      SELECT COALESCE(bad.id, bad.material_id)::text AS id, bad.material_id::text, m.code, m.name, d.name AS depot,
             bad.q::text AS q, bad.s::text AS s, (count(*) OVER ())::int AS total
      FROM bad JOIN material m ON m.id = bad.material_id JOIN depot d ON d.id = bad.depot_id
      ORDER BY m.code LIMIT ${DIAGNOSTIC_ITEM_LIMIT}`;
    const count = rows[0]?.total ?? 0;
    const n = (v: string) => Number(Number(v).toFixed(3));
    return {
      status: statusOf(count, 'ERROR'),
      count,
      items: rows.map((r) => item(`${r.id}`, `${r.code} ${r.name}`, `/stock/materials/${r.material_id}`, r.depot, { balance: n(r.q), movements: n(r.s) })),
    };
  }

  private async negativeStock(auth: AuthContext): Promise<Outcome> {
    const cfg = await this.settings.stockSettings(auth.tenantId);
    if (cfg.allowNegative) return { status: 'OK', params: { allowed: 1 } };
    return this.read(auth, async (tx) => {
      const where = { quantity: { lt: 0 }, material: { archivedAt: null } };
      const [count, rows] = await Promise.all([
        tx.stockBalance.count({ where }),
        tx.stockBalance.findMany({ where, select: { id: true, quantity: true, material: { select: { id: true, code: true, name: true } }, depot: { select: { name: true } } }, orderBy: { quantity: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
      ]);
      return {
        status: statusOf(count),
        count,
        params: { allowed: 0 },
        items: rows.map((b) => item(b.id, `${b.material.code} ${b.material.name}`, `/stock/materials/${b.material.id}`, b.depot.name, { quantity: Number(b.quantity.toFixed(3)) })),
      };
    });
  }

  // ---------------- Finans (yalnız açıklama; düzeltme yok) ----------------

  /** Tahsilatın cari hareketi yok / tutarı ya da carisi farklı / ters kaydı yapılmış ama ters hareketi yok. */
  private async paymentEntry(tx: Tx): Promise<Outcome> {
    const rows = await tx.$queryRaw<{ id: string; number: string; customer: string; amount: string; total: number }[]>`
      SELECT p.id::text, p.number, c.name AS customer, p.amount::text AS amount, (count(*) OVER ())::int AS total
      FROM payment p
      JOIN customer c ON c.id = p.customer_id
      LEFT JOIN account_entry e ON e.id = p.entry_id
      LEFT JOIN account_entry r ON r.id = p.reversal_entry_id
      WHERE e.id IS NULL OR e.total_amount <> p.amount OR e.customer_id <> p.customer_id OR e.direction <> 'CREDIT'
         OR (p.reversed_at IS NOT NULL AND (r.id IS NULL OR r.total_amount <> p.amount))
      ORDER BY p.created_at LIMIT ${DIAGNOSTIC_ITEM_LIMIT}`;
    const count = rows[0]?.total ?? 0;
    return { status: statusOf(count, 'ERROR'), count, items: rows.map((p) => item(p.id, `${p.number} · ${p.customer}`, `/account/payments/${p.id}`, null, { amount: p.amount })) };
  }

  /** Bir hareketin eşleştirilmiş (kapatılmış) tutarı kendi tutarını aşıyor. */
  private async allocationOver(tx: Tx): Promise<Outcome> {
    const rows = await tx.$queryRaw<{ id: string; number: string; customer_id: string; customer: string; amount: string; allocated: string; total: number }[]>`
      WITH sides AS (
        SELECT credit_entry_id AS entry_id, amount FROM account_allocation WHERE released_at IS NULL
        UNION ALL SELECT debit_entry_id, amount FROM account_allocation WHERE released_at IS NULL
      ), sums AS (SELECT entry_id, SUM(amount) AS s FROM sides GROUP BY entry_id)
      SELECT e.id::text, e.number, e.customer_id::text, c.name AS customer, e.total_amount::text AS amount, s.s::text AS allocated, (count(*) OVER ())::int AS total
      FROM sums s JOIN account_entry e ON e.id = s.entry_id JOIN customer c ON c.id = e.customer_id
      WHERE s.s > e.total_amount
      ORDER BY e.created_at LIMIT ${DIAGNOSTIC_ITEM_LIMIT}`;
    const count = rows[0]?.total ?? 0;
    return {
      status: statusOf(count, 'ERROR'),
      count,
      items: rows.map((r) => item(r.id, `${r.number} · ${r.customer}`, `/account/customers/${r.customer_id}`, null, { amount: r.amount, allocated: r.allocated })),
    };
  }

  // ---------------- Bildirimler ----------------

  private stuckWhere(now = new Date()) {
    return { OR: [{ status: 'QUEUED' as const, nextAttemptAt: { lt: new Date(now.getTime() - 15 * 60_000) } }, { status: 'SENDING' as const, updatedAt: { lt: new Date(now.getTime() - 20 * 60_000) } }] };
  }

  private async outboxStuck(tx: Tx): Promise<Outcome> {
    const where = this.stuckWhere();
    const [count, oldest] = await Promise.all([
      tx.message.count({ where }),
      tx.message.findFirst({ where, select: { nextAttemptAt: true }, orderBy: { nextAttemptAt: 'asc' } }),
    ]);
    const minutes = oldest ? Math.round((Date.now() - oldest.nextAttemptAt.getTime()) / 60_000) : 0;
    return { status: statusOf(count, 'ERROR'), count, params: { minutes }, link: '/messages' };
  }

  /** Geçici hatayla 4 denemede de gidemeyen, son 3 günün, süresiz ve henüz yeniden gönderilmemiş mesajlar. */
  private async retryable(tx: Tx, ids?: string[], now = new Date()) {
    const rows = await tx.message.findMany({
      where: {
        status: 'FAILED',
        attempts: { gte: MESSAGE_MAX_ATTEMPTS },
        expiresAt: null,
        channel: { in: ['SMS', 'EMAIL', 'APP'] },
        to: { not: '' },
        createdAt: { gte: new Date(now.getTime() - 3 * DAY) },
        ...(ids ? { id: { in: ids } } : {}),
      },
      select: { id: true, channel: true, to: true, createdAt: true, error: true },
      orderBy: { createdAt: 'desc' },
      take: DIAGNOSTIC_FIX_LIMIT,
    });
    if (!rows.length) return rows;
    const resent = await tx.message.findMany({ where: { resendOfId: { in: rows.map((r) => r.id) } }, select: { resendOfId: true } });
    const done = new Set(resent.map((r) => r.resendOfId));
    return rows.filter((r) => !done.has(r.id));
  }

  private async failedMessages(tx: Tx): Promise<Outcome> {
    const rows = await this.retryable(tx);
    const permanent = await tx.message.count({ where: { status: 'FAILED', attempts: { lt: MESSAGE_MAX_ATTEMPTS }, createdAt: { gte: new Date(Date.now() - 3 * DAY) } } });
    const count = rows.length;
    return {
      status: count || permanent ? 'WARN' : 'OK',
      count,
      params: { permanent },
      items: rows.map((m) => item(m.id, maskTo(m.channel, m.to), `/messages/${m.id}`, m.channel, { at: m.createdAt.toISOString() })),
      link: '/messages',
    };
  }

  private async emailConfig(tx: Tx): Promise<Outcome> {
    if (this.email.configured) return { status: 'OK' };
    const skipped = await tx.message.count({ where: { channel: 'EMAIL', status: 'SKIPPED', skipReason: 'PROVIDER_NOT_CONFIGURED', createdAt: { gte: new Date(Date.now() - 7 * DAY) } } });
    return { status: 'WARN', count: skipped, params: { skipped } };
  }

  private pushConfig(): Outcome {
    const web = this.push.configured ? 1 : 0;
    const app = this.mobilePush.configured ? 1 : 0;
    return { status: web && app ? 'OK' : 'WARN', params: { web, app } };
  }

  // ---------------- Kullanıcılar ----------------

  private orphanWhere(now = new Date()) {
    return { revokedAt: null, expiresAt: { gt: now }, user: GONE };
  }

  private async orphanSessions(tx: Tx): Promise<Outcome> {
    const where = this.orphanWhere();
    const [count, rows] = await Promise.all([
      tx.session.count({ where }),
      tx.session.findMany({ where, select: { id: true, client: true, lastUsedAt: true, user: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { lastUsedAt: 'desc' }, take: DIAGNOSTIC_FIX_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((s) => item(s.id, fullName(s.user), `/users/${s.user.id}`, s.client, { at: s.lastUsedAt.toISOString() })) };
  }

  private async owner2fa(tx: Tx, auth: AuthContext): Promise<Outcome> {
    const where = { archivedAt: null, status: 'ACTIVE' as const, totpEnabled: false, roleAssignments: { some: { role: { systemKey: 'owner' } } } };
    const [count, rows] = await Promise.all([
      tx.user.count({ where }),
      tx.user.findMany({ where, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: 'asc' }, take: DIAGNOSTIC_ITEM_LIMIT }),
    ]);
    return { status: statusOf(count), count, items: rows.map((u) => item(u.id, fullName(u), u.id === auth.userId ? '/profile' : `/users/${u.id}`)) };
  }

  /** Son 30 günde açılmış, en düşük desteklenen sürümden eski telefon uygulamaları (güncellemeden giremezler). */
  private async appVersions(tx: Tx): Promise<Outcome> {
    const min = this.env.MOBILE_MIN_VERSION;
    const devices = await tx.mobileDevice.findMany({
      where: { revokedAt: null, lastSeenAt: { gte: new Date(Date.now() - 30 * DAY) } },
      select: { id: true, appVersion: true, platform: true, userId: true },
      orderBy: { lastSeenAt: 'desc' },
      take: 2000,
    });
    const old = devices.filter((d) => compareVersions(d.appVersion, min) < 0);
    const users = new Map(
      (await tx.user.findMany({ where: { id: { in: [...new Set(old.map((d) => d.userId))] } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, u]),
    );
    return {
      status: statusOf(old.length),
      count: old.length,
      params: { min, latest: this.env.MOBILE_LATEST_VERSION, devices: devices.length },
      items: old.map((d) => item(d.id, fullName(users.get(d.userId)), `/users/${d.userId}`, d.platform, { version: d.appVersion })),
    };
  }

  // ---------------- Düzelt ----------------

  private assertFix(auth: AuthContext, check: string): DiagnosticFixKey {
    if (!(check in DIAGNOSTIC_FIXES)) throw Errors.badRequest('DIAGNOSTIC_NOT_FIXABLE');
    const key = check as DiagnosticFixKey;
    if (!this.canFix(auth, key)) throw Errors.forbidden();
    return key;
  }

  /** Önizleme: düzeltmenin dokunacağı kayıtlar (en çok 200). */
  async preview(auth: AuthContext, check: string): Promise<DiagnosticFixPreview> {
    const key = this.assertFix(auth, check);
    const o = await this.check(auth, key).catch((e) => {
      throw e instanceof Skip ? Errors.conflict('DIAGNOSTIC_NOT_MEASURABLE') : e;
    });
    let items = o.items ?? [];
    if (key === 'notifications.failed') {
      const rows = await this.read(auth, (tx) => this.retryable(tx));
      items = rows.map((m) => item(m.id, maskTo(m.channel, m.to), `/messages/${m.id}`, m.channel, { at: m.createdAt.toISOString() }));
    }
    return { check: key, count: o.count ?? items.length, items };
  }

  async fix(auth: AuthContext, check: string, ids: string[], ip: string): Promise<DiagnosticFixResult> {
    const key = this.assertFix(auth, check);
    if (DIAGNOSTIC_FIX_WITH_IDS.includes(key) && !ids.length) throw Errors.badRequest('DIAGNOSTIC_NOTHING_TO_FIX');
    return this.exclusive(async () => {
      let done = 0;
      let after: Record<string, unknown> = {};
      switch (key) {
        case 'notifications.outbox_stuck': {
          done = await this.prisma.tx(auth.tenantId, (tx) => tx.message.count({ where: this.stuckWhere() }));
          // "Gönderiliyor"da takılı kalanlar işçinin kendi kuralıyla yeniden sıraya alınır; işçi hemen çalıştırılır.
          void this.worker.run().catch((e) => this.logger.error(`Giden kutusu: ${(e as Error).message}`));
          break;
        }
        case 'notifications.failed': {
          const rows = await this.prisma.tx(auth.tenantId, (tx) => this.retryable(tx, ids));
          const created: string[] = [];
          for (const r of rows) {
            const m = await this.messages.resend(auth, r.id, true, ip);
            created.push(m.id);
          }
          done = created.length;
          after = { messageIds: rows.map((r) => r.id) };
          void this.worker.run().catch((e) => this.logger.error(`Giden kutusu: ${(e as Error).message}`));
          break;
        }
        case 'users.orphan_sessions': {
          done = await this.prisma.tx(auth.tenantId, async (tx) => {
            const r = await tx.session.updateMany({ where: { ...this.orphanWhere(), id: { in: ids } }, data: { revokedAt: new Date(), revokeReason: 'USER_ARCHIVED' } });
            return r.count;
          });
          after = { sessionIds: ids };
          break;
        }
        case 'maintenance.contract_scan_late': {
          const r = await this.contracts.scanTenant(auth.tenantId);
          done = r.renewed + r.expired;
          after = r;
          break;
        }
      }
      await this.prisma.tx(auth.tenantId, (tx) =>
        this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'system.diagnostic_fix', entityType: 'diagnostic', entityId: null, after: { check: key, done, ...after }, ip }),
      );
      return { check: key, done };
    });
  }
}


import { withManagedCustomers } from '../registry/managed-scope.js';
import { Injectable } from '@nestjs/common';
import { zipSync } from 'fflate';
import { istanbulDate, istanbulDayStart, PORTAL_ARCHIVE_MAX, portalYearRange, type ScorecardPeriod } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { AccountPortalService } from '../account/account-portal.service.js';
import { AccountPdfService } from '../account/account-pdf.service.js';
import { day, money } from '../account/ledger.js';
import { ContractPdfService } from '../contracts/contract-pdf.service.js';
import { FaultPdfService } from '../faults/fault-pdf.service.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { MaintenancePdfService } from '../maintenance/maintenance-pdf.service.js';
import { MonthlySummaryService } from '../reports/monthly-summary.service.js';
import { ScorecardService } from '../reports/scorecard.service.js';
import { PortalService } from './portal.service.js';

const MANAGER = 'building_manager';
const customerSide = { side: 'CUSTOMER' as const, archivedAt: null };
const dayOrNull = (d: Date | null) => (d ? day(d) : null);
const elevatorSelect = { id: true, name: true, code: true, building: { select: { id: true, name: true } } } as const;
type ElevatorRef = { id: string; name: string; code: string; building: { id: string; name: string } };
const ref = (e: ElevatorRef) => ({ id: e.id, name: e.name, code: e.code, building: e.building.name });

export type PortalDocuments = Awaited<ReturnType<PortalDocumentsService['list']>>;

/**
 * Ar-Ge tur 11 — portal "Belgelerim" (docs/01 "Ar-Ge tur 11", "Belgelerim:" maddeleri).
 * Yeni kural yoktur: her tür, bugün o belgeyi veren ekranın kuralıyla gelir ve kişinin göremediği türün anahtarı hiç dönmez.
 * - Bakım / arıza formu: binadaki tüm müşteri rolleri (`PortalService.scope().buildingIds`); sakinde adlar kısaltılır.
 * - Makbuz / ekstre: `AccountPortalService.access()` (görevli hiç görmez; sakin bina ayarına bağlı).
 * - Denetim raporu: `portal.inspection` + yönetici binaları. Karne / aylık özet: `portal.report_monthly` + yönetici binaları.
 * - Sözleşme: `portal.quote` + bina yöneticisi rolü, ekstreyle aynı cari kapsamı; aktif, yoksa en son (taslak asla).
 * Yanıtta maliyet, kâr, iç not, bildiren ve teknisyen bilgisi yoktur.
 */
@Injectable()
export class PortalDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portal: PortalService,
    private readonly accountPortal: AccountPortalService,
    private readonly accountPdf: AccountPdfService,
    private readonly contractPdf: ContractPdfService,
    private readonly maintenancePdf: MaintenancePdfService,
    private readonly faultPdf: FaultPdfService,
    private readonly inspections: InspectionService,
    private readonly scorecard: ScorecardService,
    private readonly monthly: MonthlySummaryService,
    private readonly audit: AuditService,
  ) {}

  // ---------- Sözleşme kapsamı ----------

  /**
   * Bina yöneticisinin sözleşmesini görebileceği cariler (hesap ekstresiyle aynı kapsam): cari ataması → o cari;
   * bina ataması → binanın carisi (23.12.2026 Cenk: çok binalı caride de her bina yöneticisi). Aday/arşivli cari yok. `manager`: kişide yönetici ataması var mı.
   */
  private async contractCustomers(tx: Tx, auth: AuthContext) {
    const rows = await tx.roleAssignment.findMany({
      where: { userId: auth.userId, role: { ...customerSide, systemKey: MANAGER } },
      select: { scopeType: true, scopeId: true },
    });
    const ids = new Set<string>();
    for (const a of rows) {
      if (!a.scopeId) continue;
      if (a.scopeType === 'CUSTOMER') {
        // Yönetim şirketi (ADR-0013): şirket yöneticisi yönettiği binaların sözleşmelerini de görür.
        for (const id of await withManagedCustomers(tx, [a.scopeId])) ids.add(id);
        continue;
      }
      if (a.scopeType !== 'BUILDING') continue;
      const b = await tx.building.findFirst({ where: { id: a.scopeId, archivedAt: null }, select: { customerId: true } });
      if (!b) continue;
      ids.add(b.customerId);
    }
    const active = ids.size ? await tx.customer.findMany({ where: { id: { in: [...ids] }, status: 'ACTIVE', archivedAt: null }, select: { id: true } }) : [];
    return { manager: rows.length > 0, customerIds: active.map((c) => c.id) };
  }

  /** Carinin portalda görünen sözleşmeleri: aktif olanlar; yoksa taslak dışındaki en son sözleşme. */
  private async portalContracts(tx: Tx, customerIds: string[]) {
    const select = { id: true, number: true, status: true, startDate: true, endDate: true, customerId: true, customer: { select: { name: true } } } as const;
    const out = [];
    for (const customerId of customerIds) {
      const active = await tx.contract.findMany({ where: { customerId, status: 'ACTIVE' }, select, orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }] });
      if (active.length) out.push(...active);
      else {
        const last = await tx.contract.findFirst({ where: { customerId, status: { not: 'DRAFT' } }, select, orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }] });
        if (last) out.push(last);
      }
    }
    return out.map((c) => ({ id: c.id, number: c.number, status: c.status, startDate: day(c.startDate), endDate: day(c.endDate), customer: { id: c.customerId, name: c.customer.name } }));
  }

  /** Portal sözleşme PDF'i: yalnız yöneticiye ve yalnız listedeki sözleşmeye; aksi 404 (rol yoksa 403). */
  async contractFile(auth: AuthContext, id: string, ip: string) {
    const c = await this.prisma.tx(auth.tenantId, async (tx) => {
      const sc = await this.contractCustomers(tx, auth);
      if (!sc.manager) throw Errors.forbidden();
      const list = await this.portalContracts(tx, sc.customerIds);
      const c = list.find((x) => x.id === id);
      if (!c) throw Errors.notFound();
      return c;
    });
    const r = await this.contractPdf.render(auth.tenantId, id);
    await this.log(auth, 'portal-contract', { contractId: id, customerId: c.customer.id }, 1, ip);
    return r;
  }

  // ---------- Liste ----------

  async list(auth: AuthContext, year: number) {
    const today = istanbulDate();
    const range = portalYearRange(year, today);
    const start = istanbulDayStart(range.from);
    const end = new Date(istanbulDayStart(range.to).getTime() + 86_400_000);
    const status = await this.portal.labelStatusFn(auth.tenantId);
    const can = (p: string) => auth.permissions.has(p);

    const base = await this.prisma.tx(auth.tenantId, async (tx) => {
      const sc = await this.portal.scope(tx, auth.userId);
      const elevators = await tx.elevator.findMany({
        where: { buildingId: { in: sc.buildingIds }, archivedAt: null },
        orderBy: [{ building: { name: 'asc' } }, { name: 'asc' }],
        select: { ...elevatorSelect, labelColor: true, labelValidUntil: true },
      });
      const elevatorIds = elevators.map((e) => e.id);
      const pending = elevatorIds.length
        ? await tx.maintenance.findMany({
            where: { elevatorId: { in: elevatorIds }, status: { not: 'COMPLETED' }, deletedAt: null },
            orderBy: [{ period: 'asc' }, { plannedDate: { sort: 'asc', nulls: 'last' } }],
            select: { elevatorId: true, period: true, plannedDate: true },
          })
        : [];
      const next = new Map<string, (typeof pending)[number]>();
      for (const m of pending) if (!next.has(m.elevatorId)) next.set(m.elevatorId, m);
      const header = {
        elevators: elevators.map((e) => {
          const m = next.get(e.id);
          return {
            ...ref(e),
            nextMaintenance: m ? { date: dayOrNull(m.plannedDate), period: day(m.period).slice(0, 7) } : null,
            label: { color: e.labelColor, validUntil: dayOrNull(e.labelValidUntil), status: status(e.labelColor, e.labelValidUntil) },
          };
        }),
      };

      // Sakin görünürlüğü (19.12.2026): tüm müşteri rolleri binadaki tüm formları açar; silinen kayıt hiç görünmez.
      const maintenance = elevatorIds.length
        ? await tx.maintenance.findMany({
            where: { elevatorId: { in: elevatorIds }, status: 'COMPLETED', deletedAt: null, completedAt: { gte: start, lt: end } },
            orderBy: { completedAt: 'desc' },
            select: { id: true, number: true, period: true, completedAt: true, elevator: { select: elevatorSelect } },
          })
        : [];
      const faults = elevatorIds.length
        ? await tx.fault.findMany({
            where: { elevatorId: { in: elevatorIds }, status: 'RESOLVED', deletedAt: null, resolvedAt: { gte: start, lt: end } },
            orderBy: { resolvedAt: 'desc' },
            select: { id: true, number: true, trapped: true, resolvedAt: true, elevator: { select: elevatorSelect } },
          })
        : [];
      const fullNames = new Set([...sc.managerBuildingIds, ...sc.staffBuildingIds]);

      // Makbuz ve ekstre: "Hesabım" kuralı (görevli hiç; sakin bina ayarına bağlı).
      let receipts: { statements: { customerId: string; customer: string; from: string; to: string }[]; payments: { id: string; number: string; paidOn: string; amount: string | null; currency: string; method: string; status: string; customer: string }[] } | undefined;
      if (can('portal.account')) {
        const access = await this.accountPortal.access(tx, auth);
        if (access.size) {
          const ids = [...access.keys()];
          const customers = await tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
          const names = new Map(customers.map((c) => [c.id, c.name]));
          const rows = await tx.payment.findMany({
            where: { customerId: { in: ids }, deletedAt: null, paidOn: { gte: new Date(`${range.from}T00:00:00Z`), lte: new Date(`${range.to}T00:00:00Z`) } },
            orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
            select: { id: true, number: true, paidOn: true, amount: true, currency: true, method: true, reversedAt: true, customerId: true },
          });
          receipts = {
            statements: customers.map((c) => ({ customerId: c.id, customer: c.name, from: range.from, to: range.to })),
            payments: rows.map((p) => ({ id: p.id, number: p.number, paidOn: day(p.paidOn), amount: money(p.amount), currency: p.currency, method: p.method, status: p.reversedAt ? 'REVERSED' : 'ACTIVE', customer: names.get(p.customerId) ?? '' })),
          };
        }
      }

      // Denetim raporları: yalnız bina yöneticisi (portal denetim ekranıyla aynı: onaylı, arşivsiz; kusur fotoğrafı hariç).
      let inspections: { id: string; number: string; inspectedOn: string | null; bodyName: string; reportNo: string; labelColor: string; validUntil: string | null; elevator: ReturnType<typeof ref>; files: { id: string; name: string; mime: string }[] }[] | undefined;
      if (can('portal.inspection') && sc.managerBuildingIds.length) {
        const rows = await tx.inspection.findMany({
          where: {
            elevator: { buildingId: { in: sc.managerBuildingIds }, archivedAt: null },
            status: 'APPROVED',
            archivedAt: null,
            OR: [{ inspectedOn: { gte: new Date(`${range.from}T00:00:00Z`), lte: new Date(`${range.to}T00:00:00Z`) } }, { inspectedOn: null, createdAt: { gte: start, lt: end } }],
          },
          orderBy: [{ inspectedOn: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
          select: { id: true, number: true, inspectedOn: true, bodyName: true, reportNo: true, labelColor: true, validUntil: true, elevator: { select: elevatorSelect }, files: { where: { defectId: null }, select: { fileId: true } } },
        });
        const fileIds = rows.flatMap((r) => r.files.map((f) => f.fileId));
        const stored = new Map((fileIds.length ? await tx.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, name: true, mime: true } }) : []).map((f) => [f.id, f]));
        inspections = rows.map((r) => ({
          id: r.id,
          number: r.number,
          inspectedOn: dayOrNull(r.inspectedOn),
          bodyName: r.bodyName,
          reportNo: r.reportNo,
          labelColor: r.labelColor,
          validUntil: dayOrNull(r.validUntil),
          elevator: ref(r.elevator),
          files: r.files.map((f) => ({ id: f.fileId, name: stored.get(f.fileId)?.name ?? '', mime: stored.get(f.fileId)?.mime ?? '' })),
        }));
      }

      // Sözleşme: ticari belge, yalnız bina yöneticisi. Yıl seçiminden bağımsız.
      let contracts: Awaited<ReturnType<PortalDocumentsService['portalContracts']>> | undefined;
      if (can('portal.quote')) {
        const cc = await this.contractCustomers(tx, auth);
        if (cc.manager) contracts = await this.portalContracts(tx, cc.customerIds);
      }

      // Aylık bakım özeti: yönetici binalarında, o ay tamamlanmış bakım olan aylar.
      let monthly: { buildingId: string; building: string; month: string }[] | undefined;
      if (can('portal.report_monthly') && sc.managerBuildingIds.length) {
        const rows = await tx.maintenance.findMany({
          where: {
            status: 'COMPLETED',
            deletedAt: null,
            period: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${range.to.slice(0, 7)}-01T00:00:00Z`) },
            elevator: { buildingId: { in: sc.managerBuildingIds }, archivedAt: null, building: { archivedAt: null } },
          },
          select: { period: true, elevator: { select: { building: { select: { id: true, name: true } } } } },
        });
        const seen = new Map<string, { buildingId: string; building: string; month: string }>();
        for (const r of rows) {
          const month = day(r.period).slice(0, 7);
          seen.set(`${r.elevator.building.id}:${month}`, { buildingId: r.elevator.building.id, building: r.elevator.building.name, month });
        }
        monthly = [...seen.values()].sort((a, b) => b.month.localeCompare(a.month) || a.building.localeCompare(b.building, 'tr'));
      }

      return {
        header,
        maintenance: maintenance.map((m) => ({ id: m.id, number: m.number, period: day(m.period).slice(0, 7), completedAt: m.completedAt!, elevator: ref(m.elevator), shortNames: !fullNames.has(m.elevator.building.id) })),
        faults: faults.map((f) => ({ id: f.id, number: f.number, trapped: f.trapped, resolvedAt: f.resolvedAt!, elevator: ref(f.elevator), shortNames: !fullNames.has(f.elevator.building.id) })),
        receipts,
        inspections,
        contracts,
        monthly,
      };
    });

    // Karne: yalnız bu yıl ("Bu yıl" ve "Son 12 ay"); geçmiş yılda karne dönemi yok.
    let scorecards: { cards: { customerId: string; customer: string; period: ScorecardPeriod }[]; monthly: { buildingId: string; building: string; month: string }[] } | undefined;
    if (base.monthly) {
      const cards = year === Number(today.slice(0, 4)) ? (await this.scorecard.portalCustomers(auth)).flatMap((c) => (['ytd', '12m'] as const).map((period) => ({ customerId: c.id, customer: c.name, period }))) : [];
      scorecards = { cards, monthly: base.monthly };
    }

    const { monthly: _m, receipts, inspections, contracts, ...rest } = base;
    // Görmediği türün anahtarı hiç dönmez (web sekmeyi buna göre gösterir).
    return {
      year,
      ...rest,
      maintenance: rest.maintenance.map(({ shortNames: _s, ...m }) => m),
      faults: rest.faults.map(({ shortNames: _s, ...f }) => f),
      ...(receipts ? { receipts } : {}),
      ...(inspections ? { inspections } : {}),
      ...(contracts ? { contracts } : {}),
      ...(scorecards ? { scorecards } : {}),
      _internal: { maintenance: rest.maintenance, faults: rest.faults },
    };
  }

  /** Web'e giden liste (iç alanlar çıkarılmış). */
  async view(auth: AuthContext, year: number) {
    const { _internal, ...out } = await this.list(auth, year);
    return out;
  }

  // ---------- ZIP ----------

  /** Yılın, kişinin Belgelerim'de görebildiği bütün belgeleri tek ZIP'te. Kural `list()` ile aynı yerden gelir. */
  async archive(auth: AuthContext, year: number, ip: string) {
    const d = await this.list(auth, year);
    const range = portalYearRange(year, istanbulDate());
    type Job = { folder: string; make: () => Promise<{ buffer: Buffer | Uint8Array; filename: string }> };
    const jobs: Job[] = [];
    for (const c of d.contracts ?? []) {
      if (c.startDate <= range.to && c.endDate >= range.from) jobs.push({ folder: 'sozlesme', make: () => this.contractPdf.render(auth.tenantId, c.id) });
    }
    for (const i of d.inspections ?? []) {
      for (const f of i.files) {
        jobs.push({
          folder: 'denetim',
          make: async () => {
            const file = await this.inspections.portalFile(auth, i.id, f.id);
            return { buffer: await streamToBuffer(file.stream), filename: `${i.number}-${file.name || f.id}` };
          },
        });
      }
    }
    for (const m of d._internal.maintenance) jobs.push({ folder: 'bakim', make: () => this.maintenancePdf.renderInternal(auth.tenantId, m.id, { shortNames: m.shortNames }) });
    for (const f of d._internal.faults) jobs.push({ folder: 'ariza', make: () => this.faultPdf.renderInternal(auth.tenantId, f.id, { shortNames: f.shortNames }) });
    for (const s of d.receipts?.statements ?? []) jobs.push({ folder: 'makbuz', make: () => this.accountPdf.statement(auth.tenantId, s.customerId, s.from, s.to) });
    for (const p of d.receipts?.payments ?? []) jobs.push({ folder: 'makbuz', make: () => this.accountPdf.receipt(auth.tenantId, { id: p.id }) });
    for (const c of (d.scorecards?.cards ?? []).filter((x) => x.period === 'ytd')) {
      jobs.push({ folder: 'karne', make: async () => this.scorecard.pdf(auth, await this.scorecard.portalCard(auth, c.customerId, 'ytd'), ip, true, { audit: false }) });
    }
    for (const m of d.scorecards?.monthly ?? []) {
      jobs.push({
        folder: 'karne',
        make: async () => {
          const r = await this.monthly.pdf(auth, await this.monthly.portalSummary(auth, m.buildingId, m.month), ip, true, { audit: false });
          return { ...r, filename: `${slug(m.building)}-${r.filename}` };
        },
      });
    }
    if (!jobs.length) throw Errors.notFound();
    if (jobs.length > PORTAL_ARCHIVE_MAX) throw Errors.conflict('ARCHIVE_TOO_LARGE');

    const files: Record<string, Uint8Array> = {};
    for (const j of jobs) {
      const r = await j.make();
      files[unique(files, `${j.folder}/${safeName(r.filename)}`)] = r.buffer instanceof Uint8Array ? r.buffer : new Uint8Array(r.buffer);
    }
    // PDF zaten sıkıştırılmıştır; ZIP yalnız paketler (level 0 hızlıdır).
    const buffer = Buffer.from(zipSync(files, { level: 0 }));
    await this.log(auth, 'portal-documents', { year }, jobs.length, ip, 'zip');
    return { buffer, filename: `belgeler-${year}.zip` };
  }

  /** İndirme geçmişi (B.9): kim, ne zaman, hangi belge; içerik yazılmaz. */
  private async log(auth: AuthContext, report: string, filters: Record<string, unknown>, rows: number, ip: string, format?: 'zip') {
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'report.pdf',
        entityType: 'report',
        entityId: report,
        after: { report, filters, rows, personal: false, hasContact: false, hasCost: false, portal: true, ...(format ? { format } : {}) },
        ip,
      }),
    );
  }
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(typeof c === 'string' ? Buffer.from(c) : Buffer.from(c));
  return Buffer.concat(chunks);
}

/** ZIP içi ad: klasör ayıracı ve denetim karakterleri çıkarılır (Türkçe harfler kalır). */
function safeName(name: string) {
  return (
    name
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 120) || 'belge'
  );
}

function slug(name: string) {
  return safeName(name).replace(/\s+/g, '-').slice(0, 40);
}

/** Aynı ad tekrarında `-2`, `-3` eki (uzantıdan önce). */
function unique(files: Record<string, Uint8Array>, path: string) {
  if (!(path in files)) return path;
  const dot = path.lastIndexOf('.');
  const [stem, ext] = dot > path.lastIndexOf('/') ? [path.slice(0, dot), path.slice(dot)] : [path, ''];
  for (let n = 2; ; n++) if (!(`${stem}-${n}${ext}` in files)) return `${stem}-${n}${ext}`;
}

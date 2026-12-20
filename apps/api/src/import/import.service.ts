import { runBaseline } from '../inspections/baseline.js';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { formatElevatorCode, searchKey } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { reserveSequence } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ELEVATOR_SEQUENCE } from '../registry/elevators.service.js';
import { buildingSearch, customerSearch, elevatorSearch, toDate } from '../registry/views.js';
import { buildPlan, detectKind, type ImportPlan, type ImportWarning } from './plan.js';
import { readTable, type Table } from './table.js';
import { linkMissingContacts } from '../registry/contacts.service.js';

export type UploadedFile = { buffer: Buffer; originalname: string; size: number };

@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Dosyaları okur, planı ve uyarıları döner. Veritabanına yazmaz. */
  async preview(auth: AuthContext, files: UploadedFile[]) {
    const plan = await this.plan(files);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ctx = await this.context(tx, plan);
      return {
        counts: plan.counts,
        newCounts: ctx.newCounts,
        warnings: [...plan.warnings, ...ctx.techWarnings],
        sample: plan.customers.slice(0, 20).map((c) => ({
          name: c.data.name,
          code: c.data.code,
          buildings: c.buildings.map((b) => ({ name: b.data.name, region: b.data.region, elevators: b.elevators.length })),
        })),
      };
    });
  }

  /**
   * Planı tek işlemde kaydeder. Daha önce aktarılmış kayıtlar (aynı kaynak kimliği) atlanır,
   * böylece aynı dosya ikinci kez yüklenirse mükerrer kayıt oluşmaz. Cari kodu sistemde zaten
   * varsa yeni cari açılmaz, binalar o cariye bağlanır.
   */
  async commit(auth: AuthContext, files: UploadedFile[], ip: string) {
    const plan = await this.plan(files);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const ctx = await this.context(tx, plan);
        const t = auth.tenantId;
        const customers: Prisma.CustomerCreateManyInput[] = [];
        const buildings: Prisma.BuildingCreateManyInput[] = [];
        const elevators: Prisma.ElevatorCreateManyInput[] = [];
        let firstNo = ctx.newCounts.elevators ? await reserveSequence(tx, t, ELEVATOR_SEQUENCE, ctx.newCounts.elevators) : 0;

        for (const c of plan.customers) {
          let customerId = ctx.customerIds.get(c.ref);
          if (!customerId) {
            customerId = uuidv7();
            customers.push({ id: customerId, tenantId: t, type: 'CORPORATE', ...c.data, search: customerSearch(c.data), importRef: c.ref });
          }
          for (const b of c.buildings) {
            let buildingId = ctx.buildingIds.get(b.ref);
            if (!buildingId) {
              buildingId = uuidv7();
              buildings.push({ id: buildingId, tenantId: t, customerId, ...b.data, search: buildingSearch(b.data), importRef: b.ref });
            }
            for (const e of b.elevators) {
              if (ctx.elevatorRefs.has(e.ref)) continue;
              const code = formatElevatorCode(firstNo++);
              elevators.push({
                tenantId: t,
                buildingId,
                code,
                ...e.data,
                labelDate: toDate(e.data.labelDate),
                labelValidUntil: toDate(e.data.labelValidUntil),
                maintenanceTechnicianId: ctx.staff.get(searchKey(e.maintenanceTechnicianName ?? '')) ?? null,
                faultTechnicianId: ctx.staff.get(searchKey(e.faultTechnicianName ?? '')) ?? null,
                importData: { ...e.importData, maintenanceTechnicianName: e.maintenanceTechnicianName, faultTechnicianName: e.faultTechnicianName },
                search: elevatorSearch({ ...e.data, code }),
                importRef: e.ref,
              });
            }
          }
        }
        await tx.customer.createMany({ data: customers });
        await tx.building.createMany({ data: buildings });
        await tx.elevator.createMany({ data: elevators });
        // Kişi rehberi (20.12.2026): aktarılan yetkili ve yöneticiler rehbere girer.
        await linkMissingContacts(tx, this.audit, { tenantId: t, userId: auth.userId, ip });
        // Aşama 9: aktarılan etiket bilgileri "Başlangıç kaydı" olarak denetim geçmişine (tekrar çalıştırmak güvenli).
        if (elevators.length) await runBaseline(tx);
        const created = { customers: customers.length, buildings: buildings.length, elevators: elevators.length };
        await this.audit.log(tx, {
          tenantId: t,
          userId: auth.userId,
          action: 'import.run',
          entityType: 'import',
          after: { source: 'liftdesk', files: files.map((f) => f.originalname), created, warnings: plan.warnings.length },
          ip,
        });
        return { created, skipped: { customers: plan.counts.customers - created.customers, buildings: plan.counts.buildings - created.buildings, elevators: plan.counts.elevators - created.elevators } };
      },
      { timeoutMs: 120_000 },
    );
  }

  private async plan(files: UploadedFile[]): Promise<ImportPlan> {
    if (!files.length) throw Errors.badRequest('IMPORT_FILE_EMPTY');
    let customers: Table | null = null;
    let elevators: Table | null = null;
    for (const f of files) {
      const table = await readTable(f);
      const kind = detectKind(table);
      if (kind === 'customers' && !customers) customers = table;
      else if (kind === 'elevators' && !elevators) elevators = table;
      else throw Errors.badRequest('IMPORT_UNKNOWN_FORMAT', { file: f.originalname });
    }
    return buildPlan(customers, elevators);
  }

  /** Daha önce aktarılmış kayıtlar, cari kodu eşleşmeleri ve personel adları. */
  private async context(tx: Tx, plan: ImportPlan) {
    const refs = plan.customers.map((c) => c.ref);
    const codes = plan.customers.map((c) => c.data.code).filter((c): c is string => Boolean(c));
    const [byRef, byCode, existingBuildings, existingElevators, users] = await Promise.all([
      tx.customer.findMany({ where: { importRef: { in: refs } }, select: { id: true, importRef: true } }),
      tx.customer.findMany({ where: { code: { in: codes, mode: 'insensitive' } }, select: { id: true, code: true } }),
      tx.building.findMany({ where: { importRef: { in: plan.customers.flatMap((c) => c.buildings.map((b) => b.ref)) } }, select: { id: true, importRef: true } }),
      tx.elevator.findMany({
        where: { importRef: { in: plan.customers.flatMap((c) => c.buildings.flatMap((b) => b.elevators.map((e) => e.ref))) } },
        select: { importRef: true },
      }),
      tx.user.findMany({ where: { archivedAt: null }, select: { id: true, firstName: true, lastName: true } }),
    ]);
    const customerIds = new Map<string, string>(byRef.map((c) => [c.importRef!, c.id]));
    const codeIds = new Map(byCode.map((c) => [c.code!.toLowerCase(), c.id]));
    for (const c of plan.customers) {
      const id = c.data.code ? codeIds.get(c.data.code.toLowerCase()) : undefined;
      if (id && !customerIds.has(c.ref)) customerIds.set(c.ref, id);
    }
    const buildingIds = new Map<string, string>(existingBuildings.map((b) => [b.importRef!, b.id]));
    const elevatorRefs = new Set(existingElevators.map((e) => e.importRef!));
    const staff = new Map(users.map((u) => [searchKey(`${u.firstName} ${u.lastName}`), u.id]));

    const techWarnings: ImportWarning[] = [];
    const unknown = new Set<string>();
    let newElevators = 0;
    let newBuildings = 0;
    for (const c of plan.customers)
      for (const b of c.buildings) {
        if (!buildingIds.has(b.ref)) newBuildings++;
        for (const e of b.elevators) {
          if (!elevatorRefs.has(e.ref)) newElevators++;
          for (const n of [e.maintenanceTechnicianName, e.faultTechnicianName])
            if (n && !staff.has(searchKey(n)) && !unknown.has(n)) {
              unknown.add(n);
              techWarnings.push({ code: 'UNKNOWN_TECHNICIAN', file: 'elevators', row: e.row, params: { value: n } });
            }
        }
      }
    return {
      customerIds,
      buildingIds,
      elevatorRefs,
      staff,
      techWarnings,
      newCounts: { customers: plan.customers.filter((c) => !customerIds.has(c.ref)).length, buildings: newBuildings, elevators: newElevators },
    };
  }
}

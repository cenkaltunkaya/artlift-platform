import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { searchKey, searchWords } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { buildingScopeWhere } from '../field/assigned-scope.js';
import { SearchWatchService } from '../field/search-watch.service.js';
import { searchWhere } from '../registry/views.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ConversationService } from '../conversations/conversation.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { RECORD_SEARCHES, type SearchCtx } from './search-records.js';
import { matchIds } from './search-text.js';

/** Yanıttaki türler. `kind` verilirse yalnız o tür aranır ve yazı boş olabilir (en yeni kayıtlar). */
export const SEARCH_KINDS = [
  'workOrders', 'contracts', 'buildings', 'staff', 'materials', 'contacts', 'portalUsers', 'maintenance', 'payments', 'inspections', 'leaves',
  'tasks', 'calls', 'conversations', 'partners', 'purchaseOrders', 'partRequests', 'assets', 'expenses', 'advances', 'announcements', 'documents', 'cheques', 'depots', 'appointments', 'archived',
] as const;
export const searchQuerySchema = z
  .object({
    q: z.string().trim().max(100).default(''),
    kind: z.enum(SEARCH_KINDS).optional(),
    limit: z.coerce.number().int().min(1).max(10).default(5),
  })
  .refine((v) => v.kind !== undefined || v.q.length >= 2, { path: ['q'] });
type Query = z.output<typeof searchQuerySchema>;

const has = (a: AuthContext, p: string) => a.permissions.has(p);

/** Kelime başına "şu alanlardan biri içerir" (iş emri ve sözleşme listesindeki arama kuralıyla aynı). */
const wordsWhere = <T>(q: string, fields: (w: string) => T[]) =>
  searchKey(q)
    .split(' ')
    .filter(Boolean)
    .map((w) => ({ OR: fields(w) }));

/**
 * Ar-Ge tur 7: Ctrl+K genel arama — iş emri, sözleşme, bina, personel, malzeme tek uçtan. Cari, asansör, arıza ve teklif
 * kendi liste uçlarından aranmaya devam eder. 26.12.2026'da kalan türler ve arşiv eklendi (search-records.ts). Her tür, ilgili liste ucunun izniyle ve veri kapsamıyla aranır; izni
 * olmayan tür boş döner (yanıt biçimi sabit). `@CustomerAccess` yok: müşteri tarafı kişi bu uca 403 alır.
 */
@Controller('search')
export class SearchController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchWatch: SearchWatchService,
    private readonly tasks: TasksService,
    private readonly conversations: ConversationService,
  ) {}

  @Get()
  async search(@CurrentAuth() a: AuthContext, @Query(new ZodPipe(searchQuerySchema)) q: Query) {
    await this.searchWatch.record(a, q.q);
    return this.prisma.tx(a.tenantId, async (tx) => {
      const take = q.limit;
      // 24.12.2026 denetim (ekran-masaustu-saha-06): telefonla arama bina yöneticisi, rehber kişisi ve portal
      // kullanıcısını da bulur; bakım (BK-), tahsilat (MKB-), denetim (DNT-) ve izin (IZN-) numaraları aranır.
      const digits = q.q.replace(/\D/g, '');
      const isPhone = digits.length >= 4 && /^[\d\s()+-]+$/.test(q.q);
      const phoneTail = digits.replace(/^(90|0)/, '');
      // Belge numarası gibi görünen sorgu ("BK-2026-0003", "mkb 12", "2026-0015"): en az bir rakam içerir.
      const docLike = q.kind !== undefined || (!isPhone && /\d/.test(q.q) && q.q.length >= 3);
      const numberWhere = { number: { contains: q.q.replace(/\s+/g, ''), mode: 'insensitive' as const } };
      const workOrders = async () => {
        const office = has(a, 'workorder.read') || has(a, 'workorder.manage');
        if (!office && !has(a, 'workorder.perform')) return [];
        // Başlıkta Türkçe harf farkı gözetilmez ("kapi" → "Kapı revizyonu").
        const titled = await matchIds(tx, q.q, Prisma.sql`work_order t`, Prisma.sql`t.title`);
        const where: Prisma.WorkOrderWhereInput = {
          deletedAt: null,
          // Teknisyen yalnızca ekibinde olduğu iş emirlerini görür (liste ucuyla aynı kural).
          ...(office ? {} : { members: { some: { userId: a.userId, removedAt: null } } }),
          OR: [
            { id: { in: titled } },
            {
              AND: wordsWhere(q.q, (w) => [
                { number: { contains: w, mode: 'insensitive' as const } },
                { title: { contains: w, mode: 'insensitive' as const } },
                { customer: { search: { contains: w } } },
                { building: { search: { contains: w } } },
              ]),
            },
          ],
        };
        const rows = await tx.workOrder.findMany({
          where,
          select: { id: true, number: true, title: true, type: true, status: true, building: { select: { name: true } }, customer: { select: { name: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, number: r.number, title: r.title, type: r.type, status: r.status, building: r.building.name, customer: r.customer.name, field: !office }));
      };
      const contracts = async () => {
        if (!has(a, 'contract.read')) return [];
        const rows = await tx.contract.findMany({
          where: {
            AND: wordsWhere(q.q, (w) => [
              { number: { contains: w, mode: 'insensitive' as const } },
              { customer: { search: { contains: w } } },
            ]),
          },
          select: { id: true, number: true, status: true, customer: { select: { name: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, number: r.number, status: r.status, customer: r.customer.name }));
      };
      const buildings = async () => {
        if (!has(a, 'building.read')) return [];
        const rows = await tx.building.findMany({
          // Teknisyen (ASSIGNED) yalnız işlerinin binalarını görür (liste ucuyla aynı yardımcı).
          where: { archivedAt: null, AND: [isPhone ? { managerPhone: { contains: phoneTail } } : { AND: searchWhere(q.q) }, await buildingScopeWhere(tx, a)] },
          select: { id: true, name: true, district: true, city: true, managerName: true, managerPhone: true, customer: { select: { name: true } } },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, name: r.name, district: r.district, city: r.city, customer: r.customer.name, ...(isPhone ? { managerName: r.managerName, managerPhone: r.managerPhone } : {}) }));
      };
      const staff = async () => {
        if (!has(a, 'staff.read')) return [];
        const digits = q.q.replace(/\D/g, '');
        const phone = digits.length >= 4 && /^[\d\s()+-]+$/.test(q.q);
        const where: Prisma.UserWhereInput = phone
          ? { ...staffWhere, phone: { contains: digits.replace(/^(90|0)/, '') } }
          : { ...staffWhere, id: { in: await matchIds(tx, q.q, Prisma.sql`app_user t`, Prisma.sql`concat_ws(' ', t.first_name, t.last_name)`) } };
        const rows = await tx.user.findMany({
          where,
          select: { id: true, firstName: true, lastName: true, phone: true, status: true },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), phone: r.phone }));
      };
      const materials = async () => {
        if (!has(a, 'stock.read')) return [];
        const rows = await tx.material.findMany({
          where: { archivedAt: null, AND: searchWords(q.q).map((w) => ({ search: { contains: w } })) },
          select: { id: true, code: true, name: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows;
      };
      const contacts = async () => {
        if (!has(a, 'contact.read')) return [];
        const rows = await tx.contact.findMany({
          where: { archivedAt: null, ...(isPhone ? { phone: { contains: phoneTail } } : { AND: searchWords(q.q).map((w) => ({ search: { contains: w } })) }) },
          select: { id: true, name: true, phone: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows;
      };
      const portalUsers = async () => {
        if (!has(a, 'portal.manage')) return [];
        const rows = await tx.user.findMany({
          where: {
            archivedAt: null,
            roleAssignments: { some: { role: { side: 'CUSTOMER' } } },
            ...(isPhone
              ? { phone: { contains: phoneTail } }
              : { id: { in: await matchIds(tx, q.q, Prisma.sql`app_user t`, Prisma.sql`concat_ws(' ', t.first_name, t.last_name)`) } }),
          },
          select: { id: true, firstName: true, lastName: true, phone: true, status: true },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), phone: r.phone, status: r.status }));
      };
      const maintenance = async () => {
        if (!docLike || !has(a, 'maintenance.read')) return [];
        const rows = await tx.maintenance.findMany({
          where: { deletedAt: null, ...numberWhere },
          select: { id: true, number: true, period: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
          orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, number: r.number ?? '', period: r.period, elevator: r.elevator.name, building: r.elevator.building.name }));
      };
      const payments = async () => {
        if (!docLike || !has(a, 'payment.read')) return [];
        const rows = await tx.payment.findMany({
          where: { deletedAt: null, ...numberWhere },
          select: { id: true, number: true, customer: { select: { name: true } } },
          orderBy: [{ paidOn: 'desc' }, { id: 'desc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, number: r.number, customer: r.customer.name }));
      };
      const inspections = async () => {
        // Teknisyenin "inspection.read" izni kendi asansörleriyle sınırlıdır; genel arama yalnız ofise açılır.
        if (!docLike || !has(a, 'inspection.manage')) return [];
        const rows = await tx.inspection.findMany({
          where: { archivedAt: null, ...numberWhere },
          select: { id: true, number: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, number: r.number, elevator: r.elevator.name, building: r.elevator.building.name }));
      };
      const leaves = async () => {
        if (!docLike || !has(a, 'leave.read')) return [];
        const rows = await tx.leaveRequest.findMany({
          where: numberWhere,
          select: { id: true, number: true, userId: true },
          orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
          take,
        });
        const users = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
        return rows.map((r) => ({ id: r.id, number: r.number, name: users.get(r.userId) ?? '' }));
      };
      const ctx: SearchCtx = { tx, a, q: q.q, take, tasks: this.tasks, conversations: this.conversations };
      const wants = (k: string) => q.kind === undefined || q.kind === k;
      const run = async <T>(k: string, f: () => Promise<T[]>) => (wants(k) ? await f() : []);
      // Aynı işlem (transaction) içinde sırayla: tek bağlantı paylaşılır.
      return {
        contacts: await run('contacts', contacts),
        portalUsers: await run('portalUsers', portalUsers),
        maintenance: await run('maintenance', maintenance),
        payments: await run('payments', payments),
        inspections: await run('inspections', inspections),
        leaves: await run('leaves', leaves),
        workOrders: await run('workOrders', workOrders),
        contracts: await run('contracts', contracts),
        buildings: await run('buildings', buildings),
        staff: await run('staff', staff),
        materials: await run('materials', materials),
        tasks: await run('tasks', () => RECORD_SEARCHES.tasks(ctx)),
        calls: await run('calls', () => RECORD_SEARCHES.calls(ctx)),
        conversations: await run('conversations', () => RECORD_SEARCHES.conversations(ctx)),
        partners: await run('partners', () => RECORD_SEARCHES.partners(ctx)),
        purchaseOrders: await run('purchaseOrders', () => RECORD_SEARCHES.purchaseOrders(ctx)),
        partRequests: await run('partRequests', () => RECORD_SEARCHES.partRequests(ctx)),
        assets: await run('assets', () => RECORD_SEARCHES.assets(ctx)),
        expenses: await run('expenses', () => RECORD_SEARCHES.expenses(ctx)),
        advances: await run('advances', () => RECORD_SEARCHES.advances(ctx)),
        announcements: await run('announcements', () => RECORD_SEARCHES.announcements(ctx)),
        documents: await run('documents', () => RECORD_SEARCHES.documents(ctx)),
        cheques: await run('cheques', () => RECORD_SEARCHES.cheques(ctx)),
        depots: await run('depots', () => RECORD_SEARCHES.depots(ctx)),
        appointments: await run('appointments', () => RECORD_SEARCHES.appointments(ctx)),
        archived: await run('archived', () => RECORD_SEARCHES.archived(ctx)),
      };
    });
  }
}

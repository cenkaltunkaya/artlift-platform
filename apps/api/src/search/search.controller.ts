import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { searchKey, searchWords } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { buildingScopeWhere } from '../field/assigned-scope.js';
import { searchWhere } from '../registry/views.js';
import { staffWhere } from '../oncall/oncall.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});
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
 * kendi liste uçlarından aranmaya devam eder. Her tür, ilgili liste ucunun izniyle ve veri kapsamıyla aranır; izni
 * olmayan tür boş döner (yanıt biçimi sabit). `@CustomerAccess` yok: müşteri tarafı kişi bu uca 403 alır.
 */
@Controller('search')
export class SearchController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  search(@CurrentAuth() a: AuthContext, @Query(new ZodPipe(searchQuerySchema)) q: Query) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const take = q.limit;
      const workOrders = async () => {
        const office = has(a, 'workorder.read') || has(a, 'workorder.manage');
        if (!office && !has(a, 'workorder.perform')) return [];
        const where: Prisma.WorkOrderWhereInput = {
          deletedAt: null,
          // Teknisyen yalnızca ekibinde olduğu iş emirlerini görür (liste ucuyla aynı kural).
          ...(office ? {} : { members: { some: { userId: a.userId, removedAt: null } } }),
          AND: wordsWhere(q.q, (w) => [
            { number: { contains: w, mode: 'insensitive' as const } },
            { title: { contains: w, mode: 'insensitive' as const } },
            { customer: { search: { contains: w } } },
            { building: { search: { contains: w } } },
          ]),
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
          where: { archivedAt: null, AND: [...searchWhere(q.q), await buildingScopeWhere(tx, a)] },
          select: { id: true, name: true, district: true, city: true, customer: { select: { name: true } } },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take,
        });
        return rows.map((r) => ({ id: r.id, name: r.name, district: r.district, city: r.city, customer: r.customer.name }));
      };
      const staff = async () => {
        if (!has(a, 'staff.read')) return [];
        const digits = q.q.replace(/\D/g, '');
        const phone = digits.length >= 4 && /^[\d\s()+-]+$/.test(q.q);
        const where: Prisma.UserWhereInput = phone
          ? { ...staffWhere, phone: { contains: digits.replace(/^(90|0)/, '') } }
          : {
              ...staffWhere,
              AND: q.q
                .split(/\s+/)
                .filter(Boolean)
                .map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }] })),
            };
        const rows = await tx.user.findMany({
          where,
          select: { id: true, firstName: true, lastName: true, phone: true },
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
      // Aynı işlem (transaction) içinde sırayla: tek bağlantı paylaşılır.
      return {
        workOrders: await workOrders(),
        contracts: await contracts(),
        buildings: await buildings(),
        staff: await staff(),
        materials: await materials(),
      };
    });
  }
}

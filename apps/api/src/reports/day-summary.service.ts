import { Injectable } from '@nestjs/common';
import { istanbulDate, OPEN_FAULT_STATUSES } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { boundsOf, has, QUOTE_NOT_COUNTED, toDay, ZERO } from './report-common.js';

const LIST_MAX = 50;

/**
 * Ofis gün sonu özeti (20.12.2026, kullanıcı denemesi "ofis-elif"): seçilen Türkiye gününde açılan / giderilen / iptal
 * edilen arızalar ve şu an açık olanlar, yapılan ve o güne planlanmış bakımlar, gönderilen ve kararlanan teklifler,
 * alınan tahsilatlar, stok hareketleri, görüşme notları ve bekleyen geri dönüşler. Her bölüm yalnız ilgili okuma yetkisi olana döner (yoksa null); iç maliyet yoktur.
 * Kayıtlardan okunur, yeni veri tutmaz. Kişi kapsamlı (ASSIGNED) kullanıcı firma geneli özeti görmez.
 */
@Injectable()
export class DaySummaryService {
  constructor(private readonly prisma: PrismaService) {}

  summary(auth: AuthContext, q: { date?: string }) {
    if (isAssignedScope(auth)) throw Errors.forbidden();
    const today = istanbulDate();
    const date = q.date && q.date <= today ? q.date : today;
    const r = boundsOf({ from: date, to: date });
    const inDay = { gte: r.start, lt: r.end };
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const faults = has(auth, 'fault.read')
        ? await (async () => {
            const opened = await tx.fault.findMany({
              where: { createdAt: inDay },
              select: {
                id: true,
                number: true,
                status: true,
                trapped: true,
                urgent: true,
                source: true,
                createdAt: true,
                elevator: { select: { code: true, building: { select: { name: true } } } },
                assignee: { select: { firstName: true, lastName: true } },
              },
              orderBy: { createdAt: 'asc' },
            });
            const open = { status: { in: [...OPEN_FAULT_STATUSES] } };
            return {
              opened: opened.length,
              openedTrapped: opened.filter((f) => f.trapped).length,
              resolved: await tx.fault.count({ where: { status: 'RESOLVED', resolvedAt: inDay } }),
              officeClosed: await tx.fault.count({ where: { status: 'RESOLVED', resolvedAt: inDay, officeClosedById: { not: null } } }),
              cancelled: await tx.fault.count({ where: { status: 'CANCELLED', cancelledAt: inDay } }),
              openNow: await tx.fault.count({ where: open }),
              openTrapped: await tx.fault.count({ where: { ...open, trapped: true } }),
              openUrgent: await tx.fault.count({ where: { ...open, urgent: true, trapped: false } }),
              unassigned: await tx.fault.count({ where: { status: 'OPEN', assigneeId: null } }),
              list: opened.slice(0, LIST_MAX).map((f) => ({
                id: f.id,
                number: f.number,
                status: f.status,
                trapped: f.trapped,
                urgent: f.urgent,
                source: f.source,
                createdAt: f.createdAt,
                elevatorCode: f.elevator.code,
                buildingName: f.elevator.building.name,
                assignee: f.assignee,
              })),
            };
          })()
        : null;

      const maintenance = has(auth, 'maintenance.read')
        ? {
            completed: await tx.maintenance.count({ where: { status: 'COMPLETED', completedAt: inDay } }),
            plannedToday: await tx.maintenance.count({ where: { plannedDate: toDay(date) } }),
            plannedTodayOpen: await tx.maintenance.count({ where: { plannedDate: toDay(date), status: { not: 'COMPLETED' } } }),
            monthOpen: await tx.maintenance.count({ where: { period: toDay(`${date.slice(0, 7)}-01`), status: { not: 'COMPLETED' } } }),
          }
        : null;

      const quotes = has(auth, 'quote.read')
        ? {
            sent: await tx.quote.count({ where: { status: { notIn: [...QUOTE_NOT_COUNTED] }, sentAt: inDay } }),
            approved: await tx.quote.count({ where: { status: { in: ['APPROVED', 'CONVERTED'] }, decidedAt: inDay } }),
            rejected: await tx.quote.count({ where: { status: 'REJECTED', decidedAt: inDay } }),
          }
        : null;

      const payments = has(auth, 'payment.read')
        ? await (async () => {
            const rows = await tx.payment.groupBy({
              by: ['method', 'currency'],
              where: { reversedAt: null, paidOn: toDay(date) },
              _sum: { amount: true },
              _count: { _all: true },
            });
            const byMethod: Record<string, { count: number; total: string }> = {};
            let count = 0;
            let total = ZERO;
            for (const row of rows) {
              // Döviz tahsilatı TL toplamına karışmaz; ayrı satırda gösterilir.
              const key = row.currency === 'TRY' ? row.method : `${row.method}:${row.currency}`;
              byMethod[key] = { count: row._count._all, total: (row._sum.amount ?? ZERO).toFixed(2) };
              count += row._count._all;
              if (row.currency === 'TRY') total = total.plus(row._sum.amount ?? ZERO);
            }
            return { count, total: total.toFixed(2), byMethod };
          })()
        : null;

      const stock = has(auth, 'stock.read')
        ? {
            movements: await tx.stockMovement.count({ where: { createdAt: inDay, type: { not: 'REVERSAL' } } }),
            received: await tx.stockMovement.count({ where: { createdAt: inDay, type: 'IN' } }),
          }
        : null;

      // Görüşme notları (20.12 "gün sonuna geri dönülecek görüşme sayısı"): gün içinde yazılan not, şu an bekleyen geri dönüş.
      const calls = has(auth, 'call.read')
        ? {
            logged: await tx.callNote.count({ where: { archivedAt: null, createdAt: inDay } }),
            callbackOpen: await tx.callNote.count({ where: { archivedAt: null, callback: true, callbackDoneAt: null } }),
            callbackDone: await tx.callNote.count({ where: { archivedAt: null, callbackDoneAt: inDay } }),
          }
        : null;

      return { date, today: date === today, faults, maintenance, quotes, payments, stock, calls };
    });
  }
}

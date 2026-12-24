import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { noteJobError, registerJob, trackJob } from '../common/job-heartbeat.js';
import { addDays, istanbulDate, WARRANTY_NOTICE_DAYS, warrantyInfo } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Garanti bildirimi türü (zil + anlık bildirim). */
export const WARRANTY_EXPIRING_NOTIFICATION = 'elevator.warranty_expiring';

const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** Ar-Ge tur 11: asansör garantide mi (bugün, Türkiye günü). Arıza ayrıntısı, parça talebi ve teklif aynı kuralı kullanır. */
export const elevatorWarranty = (e: { warrantyStatus: string; warrantyUntil: Date | null }, now = new Date()) =>
  warrantyInfo({ warrantyStatus: e.warrantyStatus, warrantyUntil: dayOf(e.warrantyUntil) }, istanbulDate(now));

/** "Garantisi bitenler (60 gün)" süzgeci: garanti dışı seçilmemiş, bitişi bugün ile bugün+60 gün arasında. */
export function warrantyExpiringWhere(now = new Date()): Prisma.ElevatorWhereInput {
  const today = istanbulDate(now);
  return { warrantyStatus: { not: 'OUT_OF_WARRANTY' }, warrantyUntil: { gte: toDate(today), lte: toDate(addDays(today, WARRANTY_NOTICE_DAYS)) } };
}

/**
 * Ar-Ge tur 11 — garanti takibi: garanti bitişine 60 gün kala ofise (teklif hazırlama izni olanlara, `quote.create`) her asansör için
 * BİR KEZ "AL-… garantisi bitiyor, bakım sözleşmesi teklif edin" bildirimi. İdempotent: bildirimin gittiği bitiş günü
 * asansöre yazılır (`warranty_notice_for`, koşullu güncelleme); bitiş değişirse yeni bitiş için yine bir kez gider.
 * Mevcut desen: saatlik zamanlayıcı, testte kapalı (testler `scan` çağırır).
 */
@Injectable()
export class WarrantyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Garanti');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('warranty', 60 * 60_000, 70_000);
    const run = () => void trackJob('warranty', () => this.scan()).catch((e) => this.logger.error(e));
    setTimeout(run, 70_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Dönen: bildirimi yeni yazılan asansör sayısı. */
  async scan(now = new Date()) {
    let sent = 0;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      try {
        sent += await this.scanTenant(t.id, now);
      } catch (e) {
        this.logger.error(`Firma ${t.id}: ${(e as Error).message}`);
        noteJobError(e);
      }
    }
    return sent;
  }

  async scanTenant(tenantId: string, now = new Date()) {
    return this.prisma.tx(tenantId, async (tx) => {
      const rows = await tx.elevator.findMany({
        where: { AND: [warrantyExpiringWhere(now), { archivedAt: null, lifecycle: 'ACTIVE', building: { archivedAt: null } }] },
        select: { id: true, code: true, name: true, warrantyUntil: true, warrantyNoticeFor: true, building: { select: { name: true } } },
        orderBy: { warrantyUntil: 'asc' },
        take: 500,
      });
      const due = rows.filter((e) => dayOf(e.warrantyNoticeFor) !== dayOf(e.warrantyUntil));
      if (!due.length) return 0;
      const to = await usersWithPermission(tx, 'quote.create');
      let n = 0;
      for (const e of due) {
        const until = dayOf(e.warrantyUntil)!;
        const { count } = await tx.elevator.updateMany({
          where: { id: e.id, warrantyUntil: e.warrantyUntil, OR: [{ warrantyNoticeFor: null }, { warrantyNoticeFor: { not: e.warrantyUntil! } }] },
          data: { warrantyNoticeFor: e.warrantyUntil },
        });
        if (!count) continue;
        await notifyUsers(tx, tenantId, to, WARRANTY_EXPIRING_NOTIFICATION, { elevatorId: e.id, code: e.code, elevator: e.name, building: e.building.name, until, url: `/elevators/${e.id}` }, { now });
        await this.audit.log(tx, { tenantId, action: 'elevator.warranty_notice', entityType: 'elevator', entityId: e.id, after: { code: e.code, warrantyUntil: until } });
        n++;
      }
      return n;
    });
  }
}

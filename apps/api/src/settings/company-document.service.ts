import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { addDays, COMPANY_DOCUMENT_REMIND_DAYS, companyDocumentSchema, companyDocumentState, istanbulDate } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';

type Input = z.output<typeof companyDocumentSchema>;
const select = { id: true, name: true, docNo: true, validUntil: true, note: true, taskIds: true, version: true, createdAt: true, updatedAt: true } as const;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const tr = (iso: string) => iso.split('-').reverse().join('.');

/**
 * Denetim 24.12.2026 (urun-18): firma belgeleri. Görme `settings.read`, yazma `settings.manage`. Bitişe 60 ve 30 gün kala
 * kaydı girene saatsiz hatırlatma görevi açılır; tarih değişince eski açık görevler iptal edilip yenisi açılır.
 */
@Injectable()
export class CompanyDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async rows(tx: Tx) {
    const today = istanbulDate();
    const rows = await tx.companyDocument.findMany({ where: { deletedAt: null }, select, orderBy: [{ validUntil: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }] });
    return rows.map(({ taskIds, ...r }) => ({ ...r, validUntil: day(r.validUntil), state: companyDocumentState(day(r.validUntil), today), reminderCount: taskIds.length }));
  }

  list(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, (tx) => this.rows(tx));
  }

  private async reminders(tx: Tx, auth: AuthContext, input: Input): Promise<string[]> {
    if (!input.remind || !input.validUntil) return [];
    const today = istanbulDate();
    const ids: string[] = [];
    for (const before of COMPANY_DOCUMENT_REMIND_DAYS) {
      const on = addDays(input.validUntil, -before);
      if (on <= today) continue;
      const t = await tx.task.create({
        data: {
          tenantId: auth.tenantId,
          title: `Firma belgesi bitiyor (${before} gün): ${input.name}`,
          note: `${input.name}${input.docNo ? ` (no: ${input.docNo})` : ''} belgesinin bitiş tarihi ${tr(input.validUntil)}. Yenileme başvurusunu yapın.`,
          assigneeId: auth.userId,
          dueAt: new Date(`${on}T09:00:00+03:00`),
          allDay: true,
          priority: before <= 30 ? 'IMPORTANT' : 'NORMAL',
          createdById: auth.userId,
        },
        select: { id: true },
      });
      ids.push(t.id);
    }
    return ids;
  }

  private async cancelTasks(tx: Tx, ids: string[]) {
    if (ids.length) await tx.task.updateMany({ where: { id: { in: ids }, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  }

  create(auth: AuthContext, input: Input, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const taskIds = await this.reminders(tx, auth, input);
      const created = await tx.companyDocument.create({
        data: { tenantId: auth.tenantId, name: input.name, docNo: input.docNo, validUntil: input.validUntil ? new Date(`${input.validUntil}T00:00:00Z`) : null, note: input.note, taskIds, createdById: auth.userId },
        select: { id: true },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.company_document_create', entityType: 'company_document', entityId: created.id, after: { name: input.name, docNo: input.docNo, validUntil: input.validUntil ?? null, reminders: taskIds.length }, ip });
      return this.rows(tx);
    });
  }

  update(auth: AuthContext, id: string, input: Input & { version: number }, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.companyDocument.findFirst({ where: { id, deletedAt: null }, select });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      await this.cancelTasks(tx, before.taskIds);
      const taskIds = await this.reminders(tx, auth, input);
      await tx.companyDocument.update({
        where: { id },
        data: { name: input.name, docNo: input.docNo, validUntil: input.validUntil ? new Date(`${input.validUntil}T00:00:00Z`) : null, note: input.note, taskIds, version: { increment: 1 } },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'settings.company_document_update',
        entityType: 'company_document',
        entityId: id,
        before: { name: before.name, docNo: before.docNo, validUntil: day(before.validUntil) },
        after: { name: input.name, docNo: input.docNo, validUntil: input.validUntil ?? null, reminders: taskIds.length },
        ip,
      });
      return this.rows(tx);
    });
  }

  remove(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.companyDocument.findFirst({ where: { id, deletedAt: null }, select });
      if (!before) throw Errors.notFound();
      await this.cancelTasks(tx, before.taskIds);
      await tx.companyDocument.update({ where: { id }, data: { deletedAt: new Date(), deletedById: auth.userId, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.company_document_delete', entityType: 'company_document', entityId: id, before: { name: before.name, docNo: before.docNo, validUntil: day(before.validUntil) }, ip });
      return this.rows(tx);
    });
  }
}

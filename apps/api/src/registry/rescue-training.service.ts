import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { addDays, createRescueTrainingSchema, istanbulDate, RESCUE_TRAINING_REMIND_BEFORE_DAYS, RESCUE_TRAINING_VALID_DAYS, rescueTrainingState } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { buildingScopeWhere } from '../field/assigned-scope.js';
import { day } from './views.js';

type CreateInput = z.output<typeof createRescueTrainingSchema>;

const select = { id: true, buildingId: true, trainedOn: true, trainerName: true, traineeName: true, traineeRole: true, note: true, taskId: true, createdAt: true } as const;

/**
 * 24.12.2026 denetim (urun-17): bina görevlisine verilen kurtarma eğitimi kayıtları. Okuma `building.read` + bina
 * kapsamı (kapsam dışı bina 404); yazma `building.update`. Kayıt düzeltilmez, yanlış girilen "Sil" ile gizlenir.
 */
@Injectable()
export class RescueTrainingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async building(tx: Tx, auth: AuthContext, id: string) {
    const b = await tx.building.findFirst({ where: { AND: [{ id }, await buildingScopeWhere(tx, auth)] }, select: { id: true, name: true, customerId: true, archivedAt: true } });
    if (!b) throw Errors.notFound();
    return b;
  }

  private async view(tx: Tx, buildingId: string) {
    const rows = await tx.rescueTraining.findMany({ where: { buildingId, deletedAt: null }, select, orderBy: [{ trainedOn: 'desc' }, { createdAt: 'desc' }], take: 50 });
    const last = rows[0] ? day(rows[0].trainedOn) : null;
    return {
      state: rescueTrainingState(last, istanbulDate()),
      lastTrainedOn: last,
      nextDueOn: last ? addDays(last, RESCUE_TRAINING_VALID_DAYS) : null,
      items: rows.map((r) => ({ ...r, trainedOn: day(r.trainedOn)! })),
    };
  }

  list(auth: AuthContext, buildingId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.building(tx, auth, buildingId);
      return this.view(tx, buildingId);
    });
  }

  create(auth: AuthContext, buildingId: string, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await this.building(tx, auth, buildingId);
      if (b.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
      const today = istanbulDate();
      if (input.trainedOn > today) throw Errors.badRequest('RESCUE_TRAINING_FUTURE');
      // Hatırlatma: bir yıl dolmadan 14 gün önce, kaydı girene saatsiz görev (geçmişe düşüyorsa açılmaz).
      let taskId: string | null = null;
      const remindOn = addDays(input.trainedOn, RESCUE_TRAINING_VALID_DAYS - RESCUE_TRAINING_REMIND_BEFORE_DAYS);
      if (input.remind && remindOn > today) {
        const task = await tx.task.create({
          data: {
            tenantId: auth.tenantId,
            title: `Kurtarma eğitimi yenilenecek: ${b.name}`,
            note: `Son eğitim ${input.trainedOn.split('-').reverse().join('.')} tarihinde verildi (${input.traineeName}). Yönetmelik yılda en az bir kez ister.`,
            assigneeId: auth.userId,
            dueAt: new Date(`${remindOn}T09:00:00+03:00`),
            allDay: true,
            refType: 'CUSTOMER',
            refId: b.customerId,
            customerId: b.customerId,
            createdById: auth.userId,
          },
          select: { id: true },
        });
        taskId = task.id;
      }
      const created = await tx.rescueTraining.create({
        data: {
          tenantId: auth.tenantId,
          buildingId,
          trainedOn: new Date(`${input.trainedOn}T00:00:00Z`),
          trainerName: input.trainerName,
          traineeName: input.traineeName,
          traineeRole: input.traineeRole ?? '',
          note: input.note ?? '',
          taskId,
          createdById: auth.userId,
        },
        select: { id: true },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'building.rescue_training',
        entityType: 'building',
        entityId: buildingId,
        after: { trainingId: created.id, trainedOn: input.trainedOn, trainerName: input.trainerName, traineeName: input.traineeName, traineeRole: input.traineeRole ?? '', taskId },
        ip,
      });
      return this.view(tx, buildingId);
    });
  }

  /** "Sil": kayıt gizlenir (saklanır); açık hatırlatma görevi iptal edilir. */
  remove(auth: AuthContext, buildingId: string, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.building(tx, auth, buildingId);
      const r = await tx.rescueTraining.findFirst({ where: { id, buildingId, deletedAt: null }, select });
      if (!r) throw Errors.notFound();
      await tx.rescueTraining.update({ where: { id }, data: { deletedAt: new Date(), deletedById: auth.userId } });
      if (r.taskId) await tx.task.updateMany({ where: { id: r.taskId, status: 'OPEN' }, data: { status: 'CANCELLED' } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'building.rescue_training_delete',
        entityType: 'building',
        entityId: buildingId,
        before: { trainingId: id, trainedOn: day(r.trainedOn), trainerName: r.trainerName, traineeName: r.traineeName },
        ip,
      });
      return this.view(tx, buildingId);
    });
  }
}

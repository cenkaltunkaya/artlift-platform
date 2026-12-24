import { HttpStatus, Injectable } from '@nestjs/common';
import { accurateEnough, BUILDING_LOCATION_MAX_ACCURACY_M, periodOf, type buildingLocationSchema } from '@artlift/shared';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { periodDate } from '../maintenance/scope.js';
import { buildingScopeWhere, isAssignedScope } from './assigned-scope.js';
import { fieldLocation } from './site-check.js';

type Input = z.output<typeof buildingLocationSchema>;
type RefType = Input['ref']['type'];

/** İş emrinin sahada açık sayıldığı durumlar (work-order.service FIELD_OPEN ile aynı). */
const WORK_ORDER_OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;

const has = (auth: AuthContext, p: string) => auth.permissions.has(p);

/** Kayıtlı koordinat (numeric(10,7)) gönderilenle aynı mı. */
const sameCoordinate = (stored: { toString(): string } | null, sent: number) => stored !== null && Number(stored).toFixed(7) === sent.toFixed(7);

/** İş türüne göre saha izni (başlatma uçlarıyla aynı). */
function allowedFor(auth: AuthContext, type: RefType): boolean {
  if (type === 'maintenance') return has(auth, 'maintenance.perform');
  if (type === 'fault') return has(auth, 'fault.claim');
  return has(auth, 'workorder.perform') || has(auth, 'workorder.manage');
}

/**
 * 19.12.2026 — ilk işlemde konum kaydı (gereksinimler "İlk işlemde konum kaydı", mimari aynı başlık). Binanın konumu
 * yalnız boşken ve doğruluk ≤ 50 m iken saha personeli tarafından yazılır; ofis "Konumu sıfırla" ile boşaltır.
 */
@Injectable()
export class BuildingLocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** `ref.id` bu binadaki, bu kişinin başlatabileceği bir işi gösteriyor mu (ASSIGNED kapsamı dışında da geçerli). */
  private async refBelongs(tx: Tx, auth: AuthContext, buildingId: string, ref: Input['ref']): Promise<'START' | 'IN_BUILDING' | 'NO'> {
    if (!ref.id) return 'NO';
    if (ref.type === 'maintenance') {
      const m = await tx.maintenance.findUnique({ where: { id: ref.id }, select: { period: true, status: true, performedById: true, elevator: { select: { buildingId: true } } } });
      if (!m || m.elevator.buildingId !== buildingId) return 'NO';
      // Yerine bakım: bu ayın (ya da önceki aylardan kalan) tamamlanmamış, başkasında sürmeyen bakımı herkes başlatabilir (maintenance.start ile aynı).
      const startable = m.period.getTime() <= periodDate(periodOf(new Date())).getTime() && m.status !== 'COMPLETED' && !(m.status === 'IN_PROGRESS' && m.performedById !== auth.userId);
      return startable ? 'START' : 'IN_BUILDING';
    }
    if (ref.type === 'fault') {
      const f = await tx.fault.findUnique({ where: { id: ref.id }, select: { status: true, assigneeId: true, elevator: { select: { buildingId: true } } } });
      if (!f || f.elevator.buildingId !== buildingId) return 'NO';
      const startable = f.status === 'OPEN' || (f.assigneeId === auth.userId && (f.status === 'ASSIGNED' || f.status === 'IN_PROGRESS'));
      return startable ? 'START' : 'IN_BUILDING';
    }
    const w = await tx.workOrder.findUnique({ where: { id: ref.id }, select: { buildingId: true, status: true, responsibleId: true, members: { where: { removedAt: null }, select: { userId: true } } } });
    if (!w || w.buildingId !== buildingId) return 'NO';
    const member = w.responsibleId === auth.userId || w.members.some((m) => m.userId === auth.userId);
    const open = (WORK_ORDER_OPEN as readonly string[]).includes(w.status);
    return open && (member || has(auth, 'workorder.manage')) ? 'START' : 'IN_BUILDING';
  }

  async save(auth: AuthContext, buildingId: string, input: Input, ip: string) {
    if (!allowedFor(auth, input.ref.type)) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await tx.building.findFirst({ where: { id: buildingId, archivedAt: null }, select: { id: true, latitude: true, longitude: true } });
      if (!b) throw Errors.notFound();
      const link = await this.refBelongs(tx, auth, b.id, input.ref);
      if (input.ref.id && link === 'NO') throw Errors.badRequest('LOCATION_REF_MISMATCH');
      if (isAssignedScope(auth) && link !== 'START') {
        const inScope = await tx.building.count({ where: { AND: [{ id: b.id }, await buildingScopeWhere(tx, auth)] } });
        if (!inScope) throw Errors.notFound();
      }
      if (b.latitude !== null && b.longitude !== null) {
        // Çevrimdışı tekrar gönderim (24.12.2026): kayıtlı konum gönderilenle aynıysa istek zaten işlenmiştir; 409 yerine
        // kayıtlı konum döner (ikinci denetim kaydı yazılmaz). Farklı konum (başkası kaydetmiş) yine 409.
        if (sameCoordinate(b.latitude, input.latitude) && sameCoordinate(b.longitude, input.longitude)) {
          return { buildingId: b.id, latitude: Number(b.latitude), longitude: Number(b.longitude), duplicate: true };
        }
        throw Errors.conflict('LOCATION_ALREADY_SET');
      }
      const loc = fieldLocation(input, input.at);
      if (!loc) throw Errors.badRequest('LOCATION_REQUIRED');
      if (!accurateEnough(loc.accuracy)) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'LOCATION_INACCURATE', { meta: { accuracy: Math.round(loc.accuracy ?? 0), max: BUILDING_LOCATION_MAX_ACCURACY_M } });
      }
      // Yarış: iki kişi aynı anda kaydederse ilki yazar, ikincisi 409 alır.
      const done = await tx.building.updateMany({
        where: { id: b.id, OR: [{ latitude: null }, { longitude: null }] },
        data: { latitude: loc.latitude, longitude: loc.longitude, version: { increment: 1 } },
      });
      if (!done.count) {
        const again = await tx.building.findUnique({ where: { id: b.id }, select: { latitude: true, longitude: true } });
        if (again && sameCoordinate(again.latitude, loc.latitude) && sameCoordinate(again.longitude, loc.longitude)) {
          return { buildingId: b.id, latitude: loc.latitude, longitude: loc.longitude, duplicate: true };
        }
        throw Errors.conflict('LOCATION_ALREADY_SET');
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'building.location_set',
        entityType: 'building',
        entityId: b.id,
        after: {
          latitude: loc.latitude,
          longitude: loc.longitude,
          accuracyM: Math.round(loc.accuracy ?? 0),
          source: loc.source,
          capturedAt: loc.capturedAt?.toISOString() ?? null,
          ref: input.ref,
        },
        ip,
      });
      return { buildingId: b.id, latitude: loc.latitude, longitude: loc.longitude };
    });
  }

  /** Ofis: "Konumu sıfırla" (building.update). Bir sonraki saha işleminde pencere yine çıkar. */
  async reset(auth: AuthContext, buildingId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await tx.building.findFirst({ where: { id: buildingId }, select: { id: true, latitude: true, longitude: true } });
      if (!b) throw Errors.notFound();
      if (b.latitude === null && b.longitude === null) return { buildingId: b.id, latitude: null, longitude: null, changed: false };
      await tx.building.update({ where: { id: b.id }, data: { latitude: null, longitude: null, version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'building.location_reset',
        entityType: 'building',
        entityId: b.id,
        before: { latitude: b.latitude === null ? null : Number(b.latitude), longitude: b.longitude === null ? null : Number(b.longitude) },
        after: { latitude: null, longitude: null },
        ip,
      });
      return { buildingId: b.id, latitude: null, longitude: null, changed: true };
    });
  }
}

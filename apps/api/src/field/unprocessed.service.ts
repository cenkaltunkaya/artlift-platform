import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  distanceM,
  FIELD_UNPROCESSED_MAX_FILES,
  fieldUnprocessedCloseSchema,
  fieldUnprocessedLinkSchema,
  fieldUnprocessedListSchema,
  isRuleRejection,
  type FieldUnprocessedInput,
  type FieldUnprocessedTarget,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notifyUsers } from '../messaging/outbox.js';
import { usersWithPermission } from '../contracts/common.js';
import { FILE_MAX_BYTES, storeUpload } from './uploads.js';
import { FIELD_SYNC_PERMISSIONS } from './sync.service.js';

/** Herhangi bir saha izni (M.4: "saha izni olan personel yalnız kendi kaydını yazar"). */
export const FIELD_SUBMIT_PERMISSIONS = [
  ...FIELD_SYNC_PERMISSIONS,
  'fault.request_parts',
  'payment.collect',
  'attendance.record',
  'expense.submit',
] as const;
/** Kural reddi olarak kendiliğinden kapatılan kaydın çözüm notu (ofis ekranı çeviriyle gösterir). */
export const RULE_REJECTION_NOTE = 'RULE_REJECTION';
/** Gönderilen gövde en fazla 256 KB (fotoğraflar ayrı dosya olarak gelir). */
export const PAYLOAD_MAX_BYTES = 256 * 1024;

type ListQuery = z.output<typeof fieldUnprocessedListSchema>;

/** Yoldan hedef kayıt türü + kimliği (ör. /maintenance/<id>/complete → MAINTENANCE). */
const PATH_TARGETS: [RegExp, FieldUnprocessedTarget][] = [
  [/^\/maintenance\/([0-9a-f-]{36})(\/|$)/i, 'MAINTENANCE'],
  [/^\/faults\/([0-9a-f-]{36})(\/|$)/i, 'FAULT'],
  [/^\/work-orders\/([0-9a-f-]{36})(\/|$)/i, 'WORK_ORDER'],
  [/^\/inspections\/([0-9a-f-]{36})(\/|$)/i, 'INSPECTION'],
  [/^\/payments\/([0-9a-f-]{36})(\/|$)/i, 'PAYMENT'],
  [/^\/expenses\/([0-9a-f-]{36})(\/|$)/i, 'EXPENSE'],
  [/^\/asset-assignments\/([0-9a-f-]{36})(\/|$)/i, 'ASSET_ASSIGNMENT'],
];
export function targetFromPath(path: string): { type: FieldUnprocessedTarget; id: string } | null {
  const p = path.replace(/^\/api\/v1/, '');
  for (const [re, type] of PATH_TARGETS) {
    const m = re.exec(p);
    if (m) return { type, id: m[1]!.toLowerCase() };
  }
  return null;
}

/** Hedef kayıt bu firmada var mı (RLS altında). */
async function targetExists(tx: Tx, type: FieldUnprocessedTarget, id: string): Promise<boolean> {
  const where = { where: { id } };
  switch (type) {
    case 'MAINTENANCE':
      return (await tx.maintenance.count(where)) > 0;
    case 'FAULT':
      return (await tx.fault.count(where)) > 0;
    case 'WORK_ORDER':
      return (await tx.workOrder.count(where)) > 0;
    case 'INSPECTION':
      return (await tx.inspection.count(where)) > 0;
    case 'PAYMENT':
      return (await tx.payment.count(where)) > 0;
    case 'ATTENDANCE':
      return (await tx.attendanceEvent.count(where)) > 0;
    case 'EXPENSE':
      return (await tx.expense.count(where)) > 0;
    case 'ASSET_ASSIGNMENT':
      return (await tx.assetAssignment.count(where)) > 0;
  }
}

const AUDIT_ENTITY: Record<FieldUnprocessedTarget, string> = {
  MAINTENANCE: 'maintenance',
  FAULT: 'fault',
  WORK_ORDER: 'work_order',
  INSPECTION: 'inspection',
  PAYMENT: 'payment',
  ATTENDANCE: 'attendance_event',
  EXPENSE: 'expense',
  ASSET_ASSIGNMENT: 'asset_assignment',
};

const listSelect = {
  id: true,
  userId: true,
  clientId: true,
  action: true,
  method: true,
  path: true,
  targetType: true,
  targetId: true,
  fileIds: true,
  errorStatus: true,
  errorCode: true,
  occurredAt: true,
  receivedAt: true,
  status: true,
  resolvedAt: true,
  resolutionNote: true,
  linkedType: true,
  linkedId: true,
} as const satisfies Prisma.FieldUnprocessedSelect;
type Row = Prisma.FieldUnprocessedGetPayload<{ select: typeof listSelect }>;
const listView = ({ fileIds, ...r }: Row) => ({ ...r, fileCount: fileIds.length });

/**
 * Aşama 14 (M.4): sunucunun kabul etmediği saha kaydı silinmez. Telefon onu ham hâliyle gönderir; ofis
 * (`field.unprocessed`) görür, ilgili kayda "ek kayıt" olarak bağlar veya gerekçeyle kapatır. İş kuralı yeniden
 * çalıştırılmaz (bakım tamamlanmaz, stok düşülmez) — ilk sürüm için bilinçli sadelik.
 */
@Injectable()
export class FieldUnprocessedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Kaydın okunur özeti (kullanıcı denemesi, ofis-elif): ofis ham alanlar (faultId, code) yerine asansörü ve kayıt
   * numarasını görür; hata metninin değişkenleri (ör. LOCATION_TOO_FAR için {distance}/{radius}) sunucuda doldurulur.
   * Uzaklık gönderilen konum ile binanın kayıtlı konumundan hesaplanır (telefonun yazdığı sayıya güvenilmez); sınır
   * bugünkü ayardır. Hesaplanamazsa değişken dönmez.
   */
  private async describe(tx: Tx, tenantId: string, r: { errorCode: string; payload: unknown; targetType: string | null; targetId: string | null }) {
    const p = r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload) ? (r.payload as Record<string, unknown>) : {};
    const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : null);
    const uuid = (v: string | null) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
    const elevatorSelect = { id: true, code: true, name: true, building: { select: { name: true, latitude: true, longitude: true } } } as const;
    const faultId = r.targetType === 'FAULT' ? r.targetId : uuid(str('faultId'));
    const maintenanceId = r.targetType === 'MAINTENANCE' ? r.targetId : null;
    const workOrderId = r.targetType === 'WORK_ORDER' ? r.targetId : null;
    const fault = faultId ? await tx.fault.findUnique({ where: { id: faultId }, select: { id: true, number: true, elevator: { select: elevatorSelect } } }) : null;
    const maintenance = maintenanceId
      ? await tx.maintenance.findUnique({ where: { id: maintenanceId }, select: { id: true, number: true, period: true, elevator: { select: elevatorSelect } } })
      : null;
    const workOrder = workOrderId ? await tx.workOrder.findUnique({ where: { id: workOrderId }, select: { id: true, number: true } }) : null;
    const code = str('code');
    const byCode = !fault && !maintenance && code ? await tx.elevator.findFirst({ where: { code: { equals: code.toUpperCase(), mode: 'insensitive' } }, select: elevatorSelect }) : null;
    const elevator = fault?.elevator ?? maintenance?.elevator ?? byCode ?? null;
    let errorParams: Record<string, number> | null = null;
    if (r.errorCode === 'LOCATION_TOO_FAR' && elevator?.building.latitude != null && elevator.building.longitude != null) {
      const loc = p.location && typeof p.location === 'object' ? (p.location as Record<string, unknown>) : null;
      if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
        const cfg = await this.settings.maintenanceSettings(tenantId);
        errorParams = {
          distance: Math.round(distanceM({ latitude: Number(elevator.building.latitude), longitude: Number(elevator.building.longitude) }, { latitude: loc.latitude, longitude: loc.longitude })),
          radius: cfg.radiusM,
        };
      }
    }
    return {
      errorParams,
      related: {
        elevator: elevator ? { id: elevator.id, code: elevator.code, name: elevator.name, building: elevator.building.name } : null,
        fault: fault ? { id: fault.id, number: fault.number } : null,
        maintenance: maintenance ? { id: maintenance.id, number: maintenance.number, period: maintenance.period.toISOString().slice(0, 7) } : null,
        workOrder,
      },
    };
  }

  private assertSubmitter(auth: AuthContext) {
    if (!FIELD_SUBMIT_PERMISSIONS.some((p) => auth.permissions.has(p))) throw Errors.forbidden();
  }

  async create(auth: AuthContext, input: FieldUnprocessedInput, files: UploadedFile[], ip: string) {
    this.assertSubmitter(auth);
    const payload = input.payload ?? null;
    if (Buffer.byteLength(JSON.stringify(payload)) > PAYLOAD_MAX_BYTES)
      throw new AppError(HttpStatus.PAYLOAD_TOO_LARGE, 'PAYLOAD_TOO_LARGE');
    if (files.length > FIELD_UNPROCESSED_MAX_FILES)
      throw Errors.badRequest('TOO_MANY_PHOTOS', { max: FIELD_UNPROCESSED_MAX_FILES });
    for (const f of files) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype))
        throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Tekrar gönderim (yanıt kayboldu): ikinci satır yazılmaz, dosyalar yeniden saklanmaz.
      const dup = await tx.fieldUnprocessed.findUnique({
        where: { tenantId_clientId: { tenantId: auth.tenantId, clientId: input.clientId } },
        select: listSelect,
      });
      if (dup) {
        if (dup.userId !== auth.userId) throw Errors.conflict('CLIENT_ID_REUSED');
        return { ...listView(dup), duplicate: true };
      }
      const device = input.installationId
        ? await tx.mobileDevice.findUnique({
            where: {
              tenantId_installationId: { tenantId: auth.tenantId, installationId: input.installationId },
            },
            select: { id: true, userId: true },
          })
        : null;
      const rule = isRuleRejection(input.action, input.errorCode);
      const target = targetFromPath(input.path);
      const resolved = target && (await targetExists(tx, target.type, target.id)) ? target : null;
      const fileIds: string[] = [];
      for (const [i, f] of files.entries())
        fileIds.push(
          await storeUpload(
            tx,
            this.storage,
            auth,
            'unprocessed',
            f,
            `kayit-${i + 1}.${IMAGE_TYPES[f.mimetype]}`,
          ),
        );
      const row = await tx.fieldUnprocessed.create({
        data: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          deviceId: device && device.userId === auth.userId ? device.id : null,
          clientId: input.clientId,
          action: input.action,
          method: input.method,
          path: input.path,
          targetType: resolved?.type ?? null,
          targetId: resolved?.id ?? null,
          payload: payload as Prisma.InputJsonValue,
          fileIds,
          errorStatus: input.errorStatus,
          errorCode: input.errorCode,
          occurredAt: new Date(input.occurredAt),
          // Ar-Ge tur 6 kalanları: kural reddi (eski uygulama sürümü yine gönderdiyse) saklanır ama ofise düşmez.
          ...(rule ? { status: 'CLOSED', resolvedAt: new Date(), resolutionNote: RULE_REJECTION_NOTE } : {}),
        },
        select: listSelect,
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'field.unprocessed_create',
        entityType: 'field_unprocessed',
        entityId: row.id,
        after: {
          action: row.action,
          ruleRejection: rule,
          path: row.path,
          errorStatus: row.errorStatus,
          errorCode: row.errorCode,
          files: fileIds.length,
        },
        ip,
      });
      if (rule) return { ...listView(row), duplicate: false, ruleRejection: true };
      // Ofise bildirim (OFFICE_ALERTS). Metinde kişi adı yok.
      const office = (await usersWithPermission(tx, 'field.unprocessed')).filter((id) => id !== auth.userId);
      // Hangi asansör olduğu da taşınır (kullanıcı denemesi: alt alta aynı metin, hangi iş belli değil). Kişi adı yok.
      const { related } = await this.describe(tx, auth.tenantId, { errorCode: row.errorCode, payload, targetType: row.targetType, targetId: row.targetId });
      await notifyUsers(tx, auth.tenantId, office, 'field.unprocessed_created', {
        unprocessedId: row.id,
        action: row.action,
        errorCode: row.errorCode,
        ...(related.elevator ? { elevator: related.elevator.code, building: related.elevator.building } : {}),
        ...(related.fault ? { number: related.fault.number } : related.maintenance?.number ? { number: related.maintenance.number } : {}),
        url: `/field-unprocessed/${row.id}`,
      });
      return { ...listView(row), duplicate: false };
    });
  }

  /** Ofis listesi (`field.unprocessed`) veya `mine=1` ile kişinin kendi kayıtları. */
  list(auth: AuthContext, q: ListQuery) {
    const mine = q.mine === '1' || q.mine === 'true';
    const office = auth.permissions.has('field.unprocessed');
    if (!office && (!mine || !FIELD_SUBMIT_PERMISSIONS.some((p) => auth.permissions.has(p))))
      throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.FieldUnprocessedWhereInput = {
        ...(mine ? { userId: auth.userId } : {}),
        ...(q.status === 'ALL' ? {} : { status: q.status }),
      };
      const rows = await tx.fieldUnprocessed.findMany({
        where,
        select: listSelect,
        orderBy: [{ id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      const users = mine
        ? new Map<string, { id: string; firstName: string; lastName: string }>()
        : new Map(
            (
              await tx.user.findMany({
                where: { id: { in: [...new Set(page.items.map((r) => r.userId))] } },
                select: { id: true, firstName: true, lastName: true },
              })
            ).map((u) => [u.id, u]),
          );
      const counts = mine ? null : await tx.fieldUnprocessed.count({ where: { status: 'OPEN' } });
      return {
        ...page,
        items: page.items.map((r) => ({ ...listView(r), user: users.get(r.userId) ?? null })),
        openCount: counts,
      };
    });
  }

  private async load(tx: Tx, auth: AuthContext, id: string) {
    const r = await tx.fieldUnprocessed.findUnique({ where: { id } });
    // Ofis veya gönderen; başkası (ve başka firma) 404 — varlığı sızmaz.
    if (!r || (!auth.permissions.has('field.unprocessed') && r.userId !== auth.userId))
      throw Errors.notFound();
    return r;
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, auth, id);
      const files = r.fileIds.length
        ? await tx.storedFile.findMany({
            where: { id: { in: r.fileIds } },
            select: { id: true, name: true, mime: true, size: true },
          })
        : [];
      const user = await tx.user.findUnique({
        where: { id: r.userId },
        select: { id: true, firstName: true, lastName: true },
      });
      const resolvedBy = r.resolvedById
        ? await tx.user.findUnique({
            where: { id: r.resolvedById },
            select: { id: true, firstName: true, lastName: true },
          })
        : null;
      const { fileIds: _f, tenantId: _t, deviceId: _d, resolvedById: _r, ...rest } = r;
      return { ...rest, user, resolvedBy, files, ...(await this.describe(tx, auth.tenantId, r)) };
    });
  }

  async file(auth: AuthContext, id: string, fileId: string) {
    const s = await this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, auth, id);
      if (!r.fileIds.includes(fileId)) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: fileId } });
    });
    if (!s) throw Errors.notFound();
    return { mime: s.mime, stream: this.storage.read(s.storageKey) };
  }

  /**
   * Kayda bağla: dosyalar ve form özeti hedef kaydın geçmişine ek kayıt olarak iliştirilir (iş emrinde ADDENDUM giriş,
   * diğerlerinde audit_log + dosya bağlantısı). İş kuralı yeniden çalıştırılmaz.
   */
  link(auth: AuthContext, id: string, input: z.output<typeof fieldUnprocessedLinkSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, auth, id);
      if (r.status !== 'OPEN') throw Errors.conflict('UNPROCESSED_ALREADY_RESOLVED');
      if (!(await targetExists(tx, input.targetType, input.targetId)))
        throw Errors.badRequest('LINK_TARGET_NOT_FOUND');
      const summary = {
        unprocessedId: r.id,
        action: r.action,
        occurredAt: r.occurredAt.toISOString(),
        sentBy: r.userId,
        fileIds: r.fileIds,
        note: input.note || undefined,
      };
      if (input.targetType === 'WORK_ORDER') {
        await tx.workOrderEntry.create({
          data: {
            tenantId: auth.tenantId,
            workOrderId: input.targetId,
            kind: 'ADDENDUM',
            text: input.note || `#${r.action}`,
            data: summary as Prisma.InputJsonValue,
            photoFileIds: r.fileIds,
            occurredAt: r.occurredAt,
            createdById: auth.userId,
          },
        });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'field.unprocessed_attached',
        entityType: AUDIT_ENTITY[input.targetType],
        entityId: input.targetId,
        after: summary,
        ip,
      });
      await tx.fieldUnprocessed.update({
        where: { id },
        data: {
          status: 'LINKED',
          linkedType: input.targetType,
          linkedId: input.targetId,
          resolvedById: auth.userId,
          resolvedAt: new Date(),
          resolutionNote: input.note,
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'field.unprocessed_link',
        entityType: 'field_unprocessed',
        entityId: id,
        before: { status: r.status },
        after: { status: 'LINKED', targetType: input.targetType, targetId: input.targetId, note: input.note },
        ip,
      });
      return { ok: true, status: 'LINKED' as const };
    });
  }

  close(auth: AuthContext, id: string, input: z.output<typeof fieldUnprocessedCloseSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await this.load(tx, auth, id);
      if (r.status !== 'OPEN') throw Errors.conflict('UNPROCESSED_ALREADY_RESOLVED');
      await tx.fieldUnprocessed.update({
        where: { id },
        data: {
          status: 'CLOSED',
          resolvedById: auth.userId,
          resolvedAt: new Date(),
          resolutionNote: input.note,
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'field.unprocessed_close',
        entityType: 'field_unprocessed',
        entityId: id,
        before: { status: r.status },
        after: { status: 'CLOSED', note: input.note },
        ip,
      });
      return { ok: true, status: 'CLOSED' as const };
    });
  }
}

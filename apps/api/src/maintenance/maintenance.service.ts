import { HttpStatus, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  completeMaintenanceSchema,
  distanceM,
  maintenanceListSchema,
  periodOf,
  searchKey,
  startMaintenanceSchema,
  unansweredItems,
  type Checklist,
  type CheckResult,
} from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { Prisma } from '../generated/prisma/client.js';

type StartInput = z.output<typeof startMaintenanceSchema>;
type CompleteInput = z.output<typeof completeMaintenanceSchema>;
type ListQuery = z.output<typeof maintenanceListSchema> & { elevatorId?: string };

export const PHOTO_MAX = 3;
export const FILE_MAX_BYTES = 5 * 1024 * 1024;

const periodDate = (p: string) => new Date(`${p}-01T00:00:00Z`);
const periodText = (d: Date) => d.toISOString().slice(0, 7);
const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
const elevatorRef = {
  select: {
    id: true,
    code: true,
    name: true,
    type: true,
    identityNo: true,
    archivedAt: true,
    maintenanceTechnicianId: true,
    maintenanceTechnician: userRef,
    building: {
      select: {
        id: true,
        name: true,
        region: true,
        address: true,
        district: true,
        city: true,
        latitude: true,
        longitude: true,
        customer: { select: { id: true, name: true } },
      },
    },
  },
} as const;

const listSelect = {
  id: true,
  number: true,
  period: true,
  status: true,
  startedAt: true,
  completedAt: true,
  startMethod: true,
  locationStatus: true,
  distanceM: true,
  faultCount: true,
  signatureFileId: true,
  signatureMissingReason: true,
  version: true,
  performedBy: userRef,
  elevator: elevatorRef,
} satisfies Prisma.MaintenanceSelect;

type ListRow = Prisma.MaintenanceGetPayload<{ select: typeof listSelect }>;

function listView(m: ListRow) {
  const b = m.elevator.building;
  return {
    ...m,
    period: periodText(m.period),
    signed: Boolean(m.signatureFileId),
    signatureFileId: undefined,
    elevator: { ...m.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
  };
}

@Injectable()
export class MaintenanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Ayın bakım listesini açar: aktif her asansör için o aya ait kayıt yoksa oluşturur.
   * Tekrar çalıştırmak güvenlidir (tekil anahtar). Ay içinde eklenen asansörler de listeye girer.
   */
  async ensurePeriod(tenantId: string, period: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const missing = await tx.elevator.findMany({
        where: { archivedAt: null, maintenances: { none: { period: periodDate(period) } } },
        select: { id: true },
      });
      if (!missing.length) return 0;
      const r = await tx.maintenance.createMany({
        data: missing.map((e) => ({ id: uuidv7(), tenantId, elevatorId: e.id, period: periodDate(period) })),
        skipDuplicates: true,
      });
      return r.count;
    });
  }

  private where(q: ListQuery): Prisma.MaintenanceWhereInput {
    const elevator: Prisma.ElevatorWhereInput = {};
    if (q.technicianId) elevator.maintenanceTechnicianId = q.technicianId;
    if (q.region) elevator.building = { region: q.region };
    if (q.q) {
      const words = searchKey(q.q).split(' ').filter(Boolean);
      elevator.AND = words.map((w) => ({
        OR: [{ search: { contains: w } }, { building: { search: { contains: w } } }, { building: { customer: { search: { contains: w } } } }],
      }));
    }
    const where: Prisma.MaintenanceWhereInput = { elevator };
    if (q.elevatorId) where.elevatorId = q.elevatorId;
    else {
      where.period = periodDate(q.period ?? periodOf(new Date()));
      // Arşivlenen asansörün yapılmamış bakımı listede görünmez; yapılmış olan görünür.
      where.OR = [{ status: 'COMPLETED' }, { elevator: { archivedAt: null } }];
    }
    if (q.status) where.status = q.status;
    if (q.flag === 'UNSIGNED') Object.assign(where, { status: 'COMPLETED', signatureFileId: null });
    if (q.flag === 'QR_SKIPPED') where.startMethod = 'MANUAL';
    if (q.flag === 'FAR') where.locationStatus = { in: ['FAR', 'MISSING'] };
    if (q.flag === 'FAULTS') where.faultCount = { gt: 0 };
    return where;
  }

  /** Ofis listesi: ay, durum, teknisyen, bölge ve uyarı süzgeçleri; üstte sayılar. */
  async list(auth: AuthContext, q: ListQuery) {
    const period = q.period ?? periodOf(new Date());
    if (!q.elevatorId && period === periodOf(new Date())) await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where = this.where(q);
      const rows = await tx.maintenance.findMany({
        where,
        select: listSelect,
        orderBy: q.elevatorId ? [{ period: 'desc' }] : [{ status: 'asc' }, { completedAt: 'desc' }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows.map(listView), q.limit);
      if (q.elevatorId) return page;
      const { status: _s, flag: _f, ...rest } = q;
      const grouped = await tx.maintenance.groupBy({ by: ['status'], where: this.where({ ...rest }), _count: { _all: true } });
      const counts = { PLANNED: 0, IN_PROGRESS: 0, COMPLETED: 0 };
      for (const g of grouped) counts[g.status] = g._count._all;
      return { ...page, period, counts };
    });
  }

  /** Teknisyenin bu ayki listesi: kendisine atanmış asansörler + kendi başlattıkları. */
  async mine(auth: AuthContext, q: { region?: string; q?: string }) {
    const period = periodOf(new Date());
    await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const base = this.where({ period, region: q.region, q: q.q, limit: 500 });
      const rows = await tx.maintenance.findMany({
        where: { AND: [base, { OR: [{ elevator: { maintenanceTechnicianId: auth.userId } }, { performedById: auth.userId }] }] },
        select: listSelect,
        orderBy: [{ elevator: { building: { region: 'asc' } } }, { elevator: { building: { name: 'asc' } } }, { elevator: { name: 'asc' } }],
        take: 500,
      });
      const active = await tx.maintenance.findFirst({ where: { performedById: auth.userId, status: 'IN_PROGRESS' }, select: listSelect });
      return { period, items: rows.map(listView), active: active ? listView(active) : null };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, include: { performedBy: userRef, elevator: elevatorRef } });
      if (!m) throw Errors.notFound();
      this.assertCanView(auth, m);
      const b = m.elevator.building;
      const canSeePrice = auth.permissions.has('maintenance.read');
      return {
        ...m,
        period: periodText(m.period),
        latitude: num(m.latitude),
        longitude: num(m.longitude),
        price: canSeePrice ? num(m.price) : undefined,
        elevator: { ...m.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
      };
    });
  }

  /** Ofis (maintenance.read) her bakımı görür; teknisyen kendi yaptığını veya kendisine atanmışı. */
  private assertCanView(auth: AuthContext, m: { performedById: string | null; elevator: { maintenanceTechnicianId: string | null } }) {
    if (auth.permissions.has('maintenance.read')) return;
    if (auth.permissions.has('maintenance.perform') && (m.performedById === auth.userId || m.elevator.maintenanceTechnicianId === auth.userId)) return;
    throw Errors.notFound();
  }

  /** Sahada başlatma: QR (veya yetkiyle kod), konum zorunlu; kontrol listesi o anki şablondan kopyalanır. */
  async start(auth: AuthContext, input: StartInput, ip: string) {
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    // QR zorunluysa kodla başlatma yetki ve gerekçe ister; ayar kapalıysa herkes kodla başlatabilir.
    if (input.method === 'MANUAL' && cfg.qrRequired) {
      if (!auth.permissions.has('maintenance.skip_qr')) throw Errors.badRequest('QR_REQUIRED');
      if (input.qrSkipReason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { qrSkipReason: 'errors.reason_required' } });
    }
    if (!input.location && cfg.locationRequired) throw Errors.badRequest('LOCATION_REQUIRED');
    const loc = input.location;
    const period = periodOf(new Date());
    const elevator = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.elevator.findFirst({ where: { code: { equals: input.code.toUpperCase(), mode: 'insensitive' } }, select: { id: true, archivedAt: true } }),
    );
    if (!elevator) throw Errors.badRequest('ELEVATOR_CODE_NOT_FOUND');
    if (elevator.archivedAt) throw Errors.conflict('ELEVATOR_ARCHIVED');
    await this.ensurePeriod(auth.tenantId, period);

    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({
        where: { tenantId_elevatorId_period: { tenantId: auth.tenantId, elevatorId: elevator.id, period: periodDate(period) } },
        include: { elevator: elevatorRef, performedBy: userRef },
      });
      if (!m) throw Errors.notFound();
      if (m.status === 'COMPLETED') throw Errors.conflict('MAINTENANCE_ALREADY_DONE');
      if (m.status === 'IN_PROGRESS') {
        if (m.performedById === auth.userId) return { id: m.id, resumed: true, locationStatus: m.locationStatus, distanceM: m.distanceM };
        throw Errors.conflict('MAINTENANCE_IN_PROGRESS_BY_OTHER');
      }
      const other = await tx.maintenance.findFirst({ where: { performedById: auth.userId, status: 'IN_PROGRESS' }, select: { id: true } });
      if (other) throw Errors.conflict('ANOTHER_MAINTENANCE_IN_PROGRESS');

      const b = m.elevator.building;
      let locationStatus: 'VERIFIED' | 'FAR' | 'REFERENCE_SET' | 'MISSING';
      let dist: number | null = null;
      if (!loc) {
        locationStatus = 'MISSING';
      } else if (b.latitude !== null && b.longitude !== null) {
        dist = distanceM({ latitude: Number(b.latitude), longitude: Number(b.longitude) }, loc);
        locationStatus = dist <= cfg.radiusM ? 'VERIFIED' : 'FAR';
        // Konum zorunluyken binadan uzakta başlatılamaz (ofis ayarı geçici kapatabilir).
        if (locationStatus === 'FAR' && cfg.locationRequired) throw Errors.badRequest('LOCATION_TOO_FAR', { distance: dist, radius: cfg.radiusM });
      } else {
        // Proje sahibinin kararı: konumu olmayan binada ilk bakımın konumu binanın konumu olur.
        await tx.building.update({ where: { id: b.id }, data: { latitude: loc.latitude, longitude: loc.longitude, version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'building.location_from_maintenance',
          entityType: 'building',
          entityId: b.id,
          after: { latitude: loc.latitude, longitude: loc.longitude, maintenanceId: m.id },
          ip,
        });
        locationStatus = 'REFERENCE_SET';
      }
      const updated = await tx.maintenance.update({
        where: { id: m.id },
        data: {
          status: 'IN_PROGRESS',
          performedById: auth.userId,
          startedAt: new Date(),
          startMethod: input.method,
          qrSkipReason: input.method === 'MANUAL' ? input.qrSkipReason : '',
          latitude: loc?.latitude ?? null,
          longitude: loc?.longitude ?? null,
          accuracyM: loc?.accuracy === undefined ? null : Math.round(loc.accuracy),
          distanceM: dist,
          locationStatus,
          checklist: cfg.checklist as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.start',
        entityType: 'maintenance',
        entityId: m.id,
        after: {
          elevator: m.elevator.code,
          method: input.method,
          qrSkipReason: updated.qrSkipReason,
          locationStatus,
          distanceM: dist,
          locationRequired: cfg.locationRequired,
          qrRequired: cfg.qrRequired,
        },
        ip,
      });
      return { id: m.id, resumed: false, locationStatus, distanceM: dist };
    });
  }

  /** Başlatılmış bakımı geri alır (yanlış asansör vb.): kayıt "bekliyor" durumuna döner. */
  async cancel(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true } } } });
      if (!m) throw Errors.notFound();
      const mine = m.performedById === auth.userId && auth.permissions.has('maintenance.perform');
      if (!mine && !auth.permissions.has('maintenance.manage')) throw Errors.forbidden();
      if (m.status !== 'IN_PROGRESS') throw Errors.conflict('MAINTENANCE_NOT_IN_PROGRESS');
      await tx.maintenance.update({
        where: { id },
        data: {
          status: 'PLANNED',
          performedById: null,
          startedAt: null,
          startMethod: null,
          qrSkipReason: '',
          latitude: null,
          longitude: null,
          accuracyM: null,
          distanceM: null,
          locationStatus: null,
          checklist: Prisma.DbNull,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.cancel',
        entityType: 'maintenance',
        entityId: id,
        before: { performedById: m.performedById, startedAt: m.startedAt, elevator: m.elevator.code },
        ip,
      });
      return { ok: true };
    });
  }

  /** Tamamlama: kontrol listesinin tamamı, imza veya gerekçe, en fazla 3 fotoğraf. Numara burada verilir. */
  async complete(auth: AuthContext, id: string, input: CompleteInput, files: UploadedFile[], ip: string) {
    const signature = files.find((f) => f.fieldname === 'signature');
    const photos = files.filter((f) => f.fieldname === 'photos');
    if (photos.length > PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS');
    for (const f of [...photos, ...(signature ? [signature] : [])]) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
    if (signature && input.signerName.length < 2) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signerName: 'errors.required' } });
    if (!signature && input.signatureMissingReason.length < 3)
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signatureMissingReason: 'errors.reason_required' } });

    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true, importData: true } } } });
        if (!m) throw Errors.notFound();
        if (m.performedById !== auth.userId) throw Errors.notFound();
        if (m.status === 'COMPLETED') throw Errors.conflict('MAINTENANCE_ALREADY_DONE');
        if (m.status !== 'IN_PROGRESS') throw Errors.conflict('MAINTENANCE_NOT_IN_PROGRESS');

        const checklist = (m.checklist ?? []) as Checklist;
        const known = new Set(checklist.flatMap((g) => g.items.map((i) => i.id)));
        const answers = Object.fromEntries(Object.entries(input.answers).filter(([k]) => known.has(k))) as Record<string, CheckResult>;
        const missing = unansweredItems(checklist, answers);
        if (missing.length) throw Errors.badRequest('CHECKLIST_INCOMPLETE', { count: missing.length });

        // Telefonun bildirdiği bitiş anı: başlangıçtan önce veya gelecekte olamaz.
        const now = new Date();
        const claimed = new Date(input.completedAt);
        const completedAt = new Date(Math.min(now.getTime(), Math.max(claimed.getTime(), m.startedAt!.getTime())));

        const store = async (f: UploadedFile, name: string) => {
          const fileId = uuidv7();
          const key = `${auth.tenantId}/maintenance/${id}/${fileId}.${IMAGE_TYPES[f.mimetype]}`;
          await this.storage.put(key, f.buffer);
          await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name, mime: f.mimetype, size: f.size, uploadedBy: auth.userId } });
          return fileId;
        };
        const photoIds: string[] = [];
        for (const [i, p] of photos.entries()) photoIds.push(await store(p, `foto-${i + 1}`));
        const signatureFileId = signature ? await store(signature, 'imza') : null;

        const priceRaw = ((m.elevator.importData ?? {}) as Record<string, unknown>).maintenancePrice;
        const price = typeof priceRaw === 'string' && /^\d+(\.\d{1,2})?$/.test(priceRaw) ? new Prisma.Decimal(priceRaw) : null;
        const number = await nextDocumentNumber(tx, auth.tenantId, 'MAINTENANCE', 'BK', completedAt);
        const faultCount = Object.values(answers).filter((v) => v === 'FAULT').length;

        await tx.maintenance.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            number,
            completedAt,
            receivedAt: now,
            answers,
            faultCount,
            parts: input.parts,
            note: input.note,
            photoFileIds: photoIds,
            signatureFileId,
            signerName: signature ? input.signerName : '',
            signatureMissingReason: signature ? '' : input.signatureMissingReason,
            price,
            version: { increment: 1 },
          },
        });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'maintenance.complete',
          entityType: 'maintenance',
          entityId: id,
          after: { number, elevator: m.elevator.code, faultCount, signed: Boolean(signature), photos: photoIds.length, parts: input.parts.length },
          ip,
        });
        return { id, number };
      },
      { timeoutMs: 30_000 },
    );
  }

  /** Bakıma ait fotoğraf/imza dosyası (yalnızca bu bakımın dosyaları). */
  async file(auth: AuthContext, id: string, fileId: string) {
    const m = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.maintenance.findUnique({ where: { id }, select: { performedById: true, photoFileIds: true, signatureFileId: true, elevator: { select: { maintenanceTechnicianId: true } } } }),
    );
    if (!m) throw Errors.notFound();
    this.assertCanView(auth, m);
    if (!m.photoFileIds.includes(fileId) && m.signatureFileId !== fileId) throw Errors.notFound();
    const f = await this.prisma.tx(auth.tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  async readFile(tenantId: string, fileId: string): Promise<{ mime: string; buffer: Buffer } | null> {
    const f = await this.prisma.tx(tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!f) return null;
    const chunks: Buffer[] = [];
    for await (const c of this.storage.read(f.storageKey)) chunks.push(c as Buffer);
    return { mime: f.mime, buffer: Buffer.concat(chunks) };
  }
}


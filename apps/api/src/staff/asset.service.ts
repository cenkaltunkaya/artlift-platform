import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { istanbulDate, type assetAssignSchema, type assetCreateSchema, type assetListSchema, type assetReturnSchema, type assetSignSchema, type assetUpdateSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber, reserveSequence } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { FILE_MAX_BYTES, PHOTO_MAX, storeUpload } from '../field/uploads.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { Prisma } from '../generated/prisma/client.js';
import { assertStaffUser, D, dayOrNull, fullName, money, remember, STAFF_SEQ, toDay, userRef } from './common.js';
import { renderAssetPdf, type AssetPdfData } from './asset.pdf.js';

type AssetRow = Prisma.AssetGetPayload<{ include: { assignments: true } }>;
type AssignmentRow = Prisma.AssetAssignmentGetPayload<object>;
type User = { id: string; firstName: string; lastName: string };
const normPlate = (p: string | null | undefined) => (p ? p.toUpperCase().replace(/\s+/g, '') : null);

function assignmentView(a: AssignmentRow, users: Map<string, User>) {
  return {
    id: a.id,
    number: a.number,
    assetId: a.assetId,
    user: users.get(a.userId) ?? null,
    givenAt: a.givenAt,
    givenBy: users.get(a.givenById) ?? null,
    conditionOut: a.conditionOut,
    outFileIds: a.outFileIds,
    signed: Boolean(a.outSignedAt),
    outSignerName: a.outSignerName,
    outSignedAt: a.outSignedAt,
    returnedAt: a.returnedAt,
    receivedBy: a.receivedById ? (users.get(a.receivedById) ?? null) : null,
    conditionIn: a.conditionIn,
    inNote: a.inNote,
    inFileIds: a.inFileIds,
    inSigned: Boolean(a.inSignatureFileId),
    inSignatureMissing: a.inSignatureMissing,
    version: a.version,
  };
}

/**
 * Demirbaş ve zimmet (Aşama 12). Değer iç bilgidir: yalnızca `asset.manage` yanıtında döner, tutanak PDF'ine girmez.
 * Teslim ve iade imzalıdır (personel kendi telefonundan "Teslim aldım" + imza atabilir); numara ZMT-YYYY-NNNN.
 */
@Injectable()
export class AssetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  private async users(tx: Tx, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, ...userRef })).map((u) => [u.id, u]));
  }

  private view(a: AssetRow, users: Map<string, User>, manage: boolean) {
    const open = a.assignments.find((x) => !x.returnedAt) ?? null;
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      serial: a.serial,
      plate: a.plate,
      purchasedOn: dayOrNull(a.purchasedOn),
      ...(manage ? { value: money(a.value), currency: a.currency } : {}),
      calibrationUntil: dayOrNull(a.calibrationUntil),
      vehicleInspectionUntil: dayOrNull(a.vehicleInspectionUntil),
      insuranceUntil: dayOrNull(a.insuranceUntil),
      cascoUntil: dayOrNull(a.cascoUntil),
      status: a.status,
      note: a.note,
      photoFileIds: a.photoFileIds,
      depotId: a.depotId,
      current: open ? assignmentView(open, users) : null,
      archivedAt: a.archivedAt,
      version: a.version,
    };
  }

  private async load(tx: Tx, id: string) {
    const a = await tx.asset.findUnique({ where: { id }, include: { assignments: { orderBy: { givenAt: 'desc' } } } });
    if (!a) throw Errors.notFound();
    return a;
  }

  private async detail(tx: Tx, auth: AuthContext, id: string) {
    const a = await this.load(tx, id);
    const users = await this.users(tx, a.assignments.flatMap((x) => [x.userId, x.givenById, x.receivedById]));
    return { ...this.view(a, users, auth.permissions.has('asset.manage')), history: a.assignments.map((x) => assignmentView(x, users)) };
  }

  async list(auth: AuthContext, q: z.output<typeof assetListSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.asset.findMany({
        where: {
          archivedAt: null,
          ...(q.type ? { type: q.type } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.userId ? { assignments: { some: { userId: q.userId, returnedAt: null } } } : {}),
          ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }, { serial: { contains: q.q, mode: 'insensitive' } }, { plate: { contains: q.q, mode: 'insensitive' } }] } : {}),
        },
        include: { assignments: { where: { returnedAt: null } } },
        orderBy: [{ code: 'asc' }],
        take: 1000,
      });
      const users = await this.users(tx, rows.flatMap((a) => a.assignments.flatMap((x) => [x.userId, x.givenById])));
      return rows.map((a) => this.view(a, users, auth.permissions.has('asset.manage')));
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.detail(tx, auth, id));
  }

  /** Araç: plakadan araç deposu eşlenir. */
  private async depotFor(tx: Tx, type: string, plate: string | null) {
    if (type !== 'VEHICLE' || !plate) return null;
    const depots = await tx.depot.findMany({ where: { type: 'VEHICLE', archivedAt: null, plate: { not: null } }, select: { id: true, plate: true } });
    return depots.find((d) => normPlate(d.plate) === normPlate(plate))?.id ?? null;
  }

  private dates(i: Partial<z.output<typeof assetCreateSchema>>) {
    const d = (v: string | null | undefined) => (v === undefined ? undefined : v ? toDay(v) : null);
    return {
      purchasedOn: d(i.purchasedOn),
      calibrationUntil: d(i.calibrationUntil),
      vehicleInspectionUntil: d(i.vehicleInspectionUntil),
      insuranceUntil: d(i.insuranceUntil),
      cascoUntil: d(i.cascoUntil),
    };
  }

  async create(auth: AuthContext, input: z.output<typeof assetCreateSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const n = await reserveSequence(tx, auth.tenantId, 'ASSET');
      const a = await tx.asset.create({
        data: {
          tenantId: auth.tenantId,
          code: `DMR-${String(n).padStart(4, '0')}`,
          name: input.name,
          type: input.type,
          serial: input.serial || null,
          plate: input.plate || null,
          value: input.value ? D(input.value) : null,
          note: input.note ?? '',
          depotId: await this.depotFor(tx, input.type, input.plate ?? null),
          ...this.dates(input),
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.create', entityType: 'asset', entityId: a.id, after: { ...a, value: money(a.value) }, ip });
      return this.detail(tx, auth, a.id);
    });
  }

  async update(auth: AuthContext, id: string, input: z.output<typeof assetUpdateSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await this.load(tx, id);
      if (before.version !== input.version) throw Errors.versionConflict();
      const open = before.assignments.some((x) => !x.returnedAt);
      if ((input.archived || input.status) && open) throw Errors.conflict('ASSET_ASSIGNED');
      const type = input.type ?? before.type;
      const plate = input.plate !== undefined ? input.plate || null : before.plate;
      const after = await tx.asset.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.serial !== undefined ? { serial: input.serial || null } : {}),
          ...(input.plate !== undefined ? { plate } : {}),
          ...(input.value !== undefined ? { value: input.value ? D(input.value) : null } : {}),
          ...(input.note !== undefined ? { note: input.note ?? '' } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.archived !== undefined ? { archivedAt: input.archived ? (before.archivedAt ?? new Date()) : null } : {}),
          ...(input.type !== undefined || input.plate !== undefined ? { depotId: await this.depotFor(tx, type, plate) } : {}),
          ...this.dates(input),
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.update', entityType: 'asset', entityId: id, before: { ...before, assignments: undefined, value: money(before.value) }, after: { ...after, value: money(after.value) }, ip });
      return this.detail(tx, auth, id);
    });
  }

  private checkImages(files: UploadedFile[]) {
    if (files.length > PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: PHOTO_MAX });
    for (const f of files) {
      if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
      if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    }
  }

  async addPhotos(auth: AuthContext, id: string, files: UploadedFile[], ip: string) {
    this.checkImages(files);
    if (!files.length) throw Errors.badRequest('FILE_REQUIRED');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await this.load(tx, id);
      if (a.photoFileIds.length + files.length > PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: PHOTO_MAX });
      const ids: string[] = [];
      for (const [i, f] of files.entries()) ids.push(await storeUpload(tx, this.storage, auth, `assets/${id}`, f, `foto-${i + 1}`));
      await tx.asset.update({ where: { id }, data: { photoFileIds: [...a.photoFileIds, ...ids], version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.photo', entityType: 'asset', entityId: id, after: { fileIds: ids }, ip });
      return this.detail(tx, auth, id);
    });
  }

  /**
   * Teslim (asset.manage): tarih, durum, isteğe bağlı fotoğraf, personelin imzası (ofiste alınabilir veya personel
   * kendi telefonundan atar). Araç el değiştiriyorsa araç deposundaki stoğun ne olacağı sorulur.
   */
  async assign(auth: AuthContext, assetId: string, input: z.output<typeof assetAssignSchema>, photos: UploadedFile[], signature: UploadedFile | undefined, ip: string) {
    this.checkImages([...photos, ...(signature ? [signature] : [])]);
    if (signature && input.signerName.length < 2) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signerName: 'errors.required' } });
    const id = await this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        if (input.clientId) {
          const dup = await tx.assetAssignment.findUnique({ where: { tenantId_outClientId: { tenantId: auth.tenantId, outClientId: input.clientId } } });
          if (dup) return dup.id;
        }
        await tx.$queryRaw`SELECT id FROM asset WHERE id = ${assetId}::uuid FOR UPDATE`;
        const a = await this.load(tx, assetId);
        if (a.archivedAt || a.status !== 'IN_STOCK' || a.assignments.some((x) => !x.returnedAt)) throw Errors.conflict('ASSET_NOT_AVAILABLE');
        await assertStaffUser(tx, input.userId);
        // Araç el değiştiriyorsa araç deposu
        let depotMove: { depotId: string; action: string } | null = null;
        if (a.type === 'VEHICLE' && a.depotId) {
          const depot = await tx.depot.findUnique({ where: { id: a.depotId }, select: { id: true, userId: true } });
          const lines = await tx.stockBalance.count({ where: { depotId: a.depotId, quantity: { not: 0 } } });
          if (depot && depot.userId !== input.userId) {
            if (lines && !input.depotAction) throw new AppError(HttpStatus.CONFLICT, 'VEHICLE_DEPOT_DECISION_REQUIRED', { meta: { depotId: a.depotId, lines } });
            if (input.depotAction === 'TRANSFER_TO_NEW_OWNER' || !lines) {
              await tx.depot.update({ where: { id: depot.id }, data: { userId: input.userId, version: { increment: 1 } } });
              depotMove = { depotId: depot.id, action: 'TRANSFER_TO_NEW_OWNER' };
            } else depotMove = { depotId: depot.id, action: 'KEEP' };
          }
        }
        const number = await nextDocumentNumber(tx, auth.tenantId, STAFF_SEQ.assignment[0], STAFF_SEQ.assignment[1]);
        const outFileIds: string[] = [];
        for (const [i, f] of photos.entries()) outFileIds.push(await storeUpload(tx, this.storage, auth, `assets/${assetId}`, f, `teslim-${i + 1}`));
        const sigId = signature ? await storeUpload(tx, this.storage, auth, `assets/${assetId}`, signature, 'teslim-imza') : null;
        const now = new Date();
        const asg = await tx.assetAssignment.create({
          data: {
            tenantId: auth.tenantId,
            number,
            assetId,
            userId: input.userId,
            givenAt: now,
            givenById: auth.userId,
            conditionOut: input.condition,
            outFileIds,
            outSignatureFileId: sigId,
            outSignerName: sigId ? input.signerName : '',
            outSignedAt: sigId ? now : null,
            outClientId: input.clientId ?? null,
          },
        });
        await tx.asset.update({ where: { id: assetId }, data: { status: 'ASSIGNED', version: { increment: 1 } } });
        if (!sigId) await notifyUsers(tx, auth.tenantId, [input.userId], 'asset.signature_pending', { assignmentId: asg.id, number, asset: a.name });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.assign', entityType: 'asset_assignment', entityId: asg.id, after: { number, asset: a.code, userId: input.userId, signed: Boolean(sigId), depotMove }, ip });
        return asg.id;
      },
      { timeoutMs: 30_000 },
    );
    return this.assignment(auth, id);
  }

  /** Personel kendi telefonundan "Teslim aldım" + imza (veya asset.manage ofiste). Çevrimdışı tekrar güvenli. */
  async sign(auth: AuthContext, assignmentId: string, input: z.output<typeof assetSignSchema>, signature: UploadedFile | undefined, ip: string) {
    if (!signature) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signature: 'errors.signature_required' } });
    this.checkImages([signature]);
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.assetAssignment.findUnique({ where: { id: assignmentId } });
      if (!a || (a.userId !== auth.userId && !auth.permissions.has('asset.manage'))) throw Errors.notFound();
      if (a.outSignedAt) {
        if (input.clientId && a.outClientId === input.clientId) return;
        throw Errors.conflict('ASSET_ALREADY_SIGNED');
      }
      if (a.returnedAt) throw Errors.conflict('ASSET_RETURNED');
      const sigId = await storeUpload(tx, this.storage, auth, `assets/${a.assetId}`, signature, 'teslim-imza');
      const { count } = await tx.assetAssignment.updateMany({
        where: { id: assignmentId, outSignedAt: null },
        data: { outSignatureFileId: sigId, outSignerName: input.signerName, outSignedAt: new Date(), ...(input.clientId && !a.outClientId ? { outClientId: input.clientId } : {}), version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('ASSET_ALREADY_SIGNED');
      await tx.notification.updateMany({ where: { userId: a.userId, type: 'asset.signature_pending', readAt: null, data: { path: ['assignmentId'], equals: a.id } }, data: { readAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.sign', entityType: 'asset_assignment', entityId: a.id, after: { number: a.number, signer: input.signerName, self: a.userId === auth.userId }, ip });
    });
    return this.assignment(auth, assignmentId);
  }

  /**
   * İade (asset.manage): tarih, durum (sağlam/hasarlı/kayıp), not, fotoğraf, imza (yoksa gerekçe). Hasar ve kayıp ofise
   * bildirilir; bedelin personele yansıtılması ofisin kararıdır (personel hesabına gerekçeli borç ayrı işlemle).
   */
  async return(auth: AuthContext, assignmentId: string, input: z.output<typeof assetReturnSchema>, photos: UploadedFile[], signature: UploadedFile | undefined, ip: string) {
    this.checkImages([...photos, ...(signature ? [signature] : [])]);
    if (signature && input.signerName.length < 2) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signerName: 'errors.required' } });
    if (!signature && input.signatureMissingReason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signatureMissingReason: 'errors.signature_or_reason' } });
    await this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        if (input.clientId) {
          const dup = await tx.assetAssignment.findUnique({ where: { tenantId_inClientId: { tenantId: auth.tenantId, inClientId: input.clientId } } });
          if (dup) return;
        }
        const a = await tx.assetAssignment.findUnique({ where: { id: assignmentId }, include: { asset: { select: { id: true, name: true, code: true } } } });
        if (!a) throw Errors.notFound();
        if (a.returnedAt) throw Errors.conflict('ASSET_RETURNED');
        const inFileIds: string[] = [];
        for (const [i, f] of photos.entries()) inFileIds.push(await storeUpload(tx, this.storage, auth, `assets/${a.assetId}`, f, `iade-${i + 1}`));
        const sigId = signature ? await storeUpload(tx, this.storage, auth, `assets/${a.assetId}`, signature, 'iade-imza') : null;
        const { count } = await tx.assetAssignment.updateMany({
          where: { id: assignmentId, returnedAt: null },
          data: {
            returnedAt: new Date(),
            receivedById: auth.userId,
            conditionIn: input.condition,
            inNote: input.note,
            inFileIds,
            inSignatureFileId: sigId,
            inSignerName: sigId ? input.signerName : '',
            inSignatureMissing: sigId ? '' : input.signatureMissingReason,
            inClientId: input.clientId ?? null,
            version: { increment: 1 },
          },
        });
        if (!count) throw Errors.conflict('ASSET_RETURNED');
        const status = input.condition === 'OK' ? 'IN_STOCK' : input.condition === 'DAMAGED' ? 'IN_REPAIR' : 'LOST';
        await tx.asset.update({ where: { id: a.assetId }, data: { status, version: { increment: 1 } } });
        if (input.condition !== 'OK') {
          const u = await tx.user.findUniqueOrThrow({ where: { id: a.userId }, ...userRef });
          await notifyUsers(tx, auth.tenantId, await usersWithPermission(tx, 'asset.manage'), 'asset.returned_damaged', { assignmentId: a.id, number: a.number, asset: a.asset.name, name: fullName(u), condition: input.condition });
        }
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'asset.return', entityType: 'asset_assignment', entityId: a.id, after: { number: a.number, condition: input.condition, signed: Boolean(sigId), note: input.note }, ip });
      },
      { timeoutMs: 30_000 },
    );
    return this.assignment(auth, assignmentId);
  }

  /** Zimmet kaydı: asset.read veya zimmetin sahibi. */
  async assignment(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.assetAssignment.findUnique({ where: { id }, include: { asset: { select: { id: true, code: true, name: true, type: true, serial: true, plate: true } } } });
      if (!a || (a.userId !== auth.userId && !auth.permissions.has('asset.read') && !auth.permissions.has('asset.manage'))) throw Errors.notFound();
      const users = await this.users(tx, [a.userId, a.givenById, a.receivedById]);
      return { ...assignmentView(a, users), asset: a.asset };
    });
  }

  async assignments(auth: AuthContext, q: { userId?: string; open?: boolean }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.assetAssignment.findMany({
        where: { ...(q.userId ? { userId: q.userId } : {}), ...(q.open ? { returnedAt: null } : {}) },
        include: { asset: { select: { id: true, code: true, name: true, type: true, serial: true, plate: true } } },
        orderBy: [{ givenAt: 'desc' }],
        take: 1000,
      });
      const users = await this.users(tx, rows.flatMap((a) => [a.userId, a.givenById, a.receivedById]));
      return rows.map((a) => ({ ...assignmentView(a, users), asset: a.asset }));
    });
  }

  /** "Zimmetlerim": üzerindeki demirbaşlar ve tutanaklar (değer yok). */
  async mine(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.assetAssignment.findMany({
        where: { userId: auth.userId },
        include: { asset: { select: { id: true, code: true, name: true, type: true, serial: true, plate: true, calibrationUntil: true } } },
        orderBy: [{ givenAt: 'desc' }],
      });
      const users = await this.users(tx, rows.flatMap((a) => [a.userId, a.givenById, a.receivedById]));
      const items = rows.map((a) => ({ ...assignmentView(a, users), asset: { ...a.asset, calibrationUntil: dayOrNull(a.asset.calibrationUntil) } }));
      return { open: items.filter((i) => !i.returnedAt), history: items.filter((i) => i.returnedAt), pendingSignature: items.filter((i) => !i.returnedAt && !i.signed).length };
    });
  }

  /** Tutanak PDF verisi (testte "değer yok" denetimi için ayrı). İmzalanmamış teslimde tutanak oluşmaz. */
  async pdfData(auth: AuthContext, id: string): Promise<AssetPdfData> {
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const { a, users, outSig, inSig } = await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.assetAssignment.findUnique({ where: { id }, include: { asset: { select: { code: true, name: true, type: true, serial: true, plate: true } } } });
      if (!a || (a.userId !== auth.userId && !auth.permissions.has('asset.read') && !auth.permissions.has('asset.manage'))) throw Errors.notFound();
      if (!a.outSignedAt) throw Errors.conflict('ASSET_NOT_SIGNED');
      const files = await tx.storedFile.findMany({ where: { id: { in: [a.outSignatureFileId, a.inSignatureFileId].filter((x): x is string => Boolean(x)) } } });
      return { a, users: await this.users(tx, [a.userId, a.givenById, a.receivedById]), outSig: files.find((f) => f.id === a.outSignatureFileId) ?? null, inSig: files.find((f) => f.id === a.inSignatureFileId) ?? null };
    });
    const read = async (f: { storageKey: string; mime: string } | null) => {
      if (!f || (f.mime !== 'image/png' && f.mime !== 'image/jpeg')) return null;
      const chunks: Buffer[] = [];
      for await (const c of this.storage.read(f.storageKey)) chunks.push(c as Buffer);
      return Buffer.concat(chunks);
    };
    return {
      locale: s.defaultLocale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: a.number,
      asset: { code: a.asset.code, name: a.asset.name, type: a.asset.type, serial: a.asset.serial, plate: a.asset.plate },
      person: fullName(users.get(a.userId)),
      givenAt: a.givenAt,
      givenBy: fullName(users.get(a.givenById)),
      conditionOut: a.conditionOut,
      outSigner: a.outSignerName,
      outSignedAt: a.outSignedAt,
      outSignature: await read(outSig),
      returned: a.returnedAt
        ? { at: a.returnedAt, receivedBy: fullName(users.get(a.receivedById ?? '')), condition: a.conditionIn ?? 'OK', note: a.inNote, signer: a.inSignerName, signature: await read(inSig), signatureMissing: a.inSignatureMissing }
        : null,
    };
  }

  async pdf(auth: AuthContext, id: string) {
    const data = await this.pdfData(auth, id);
    return { buffer: await renderAssetPdf(data), filename: `${data.number}.pdf` };
  }

  async file(auth: AuthContext, assetId: string, fileId: string) {
    const f = await this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.asset.findUnique({ where: { id: assetId }, include: { assignments: { select: { userId: true, outFileIds: true, inFileIds: true, outSignatureFileId: true, inSignatureFileId: true } } } });
      if (!a) throw Errors.notFound();
      const own = a.assignments.filter((x) => x.userId === auth.userId);
      const office = auth.permissions.has('asset.read') || auth.permissions.has('asset.manage');
      const allowed = new Set<string>([
        ...(office ? a.photoFileIds : []),
        ...(office ? a.assignments : own).flatMap((x) => [...x.outFileIds, ...x.inFileIds, x.outSignatureFileId, x.inSignatureFileId].filter((v): v is string => Boolean(v))),
      ]);
      if (!allowed.has(fileId)) throw Errors.notFound();
      return tx.storedFile.findUnique({ where: { id: fileId } });
    });
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  // ---------- Tarama ----------

  /** Kalibrasyon ve araç muayene/sigorta/kasko bitişine ayardaki gün (30) kala ofise günlük tek toplu bildirim. */
  async expiryScan(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    const s = await this.settings.staffSettings(tenantId);
    const until = toDay(today);
    until.setUTCDate(until.getUTCDate() + s.assetWarnDays);
    return this.prisma.tx(tenantId, async (tx) => {
      const rows = await tx.asset.findMany({
        where: { archivedAt: null, status: { notIn: ['LOST', 'SCRAPPED'] }, OR: [{ calibrationUntil: { lte: until } }, { vehicleInspectionUntil: { lte: until } }, { insuranceUntil: { lte: until } }, { cascoUntil: { lte: until } }] },
        select: { id: true, name: true, code: true, calibrationUntil: true, vehicleInspectionUntil: true, insuranceUntil: true, cascoUntil: true },
      });
      const items: { assetId: string; code: string; field: string; date: string }[] = [];
      for (const a of rows) {
        for (const [field, d] of [['CALIBRATION', a.calibrationUntil], ['INSPECTION', a.vehicleInspectionUntil], ['INSURANCE', a.insuranceUntil], ['CASCO', a.cascoUntil]] as const) {
          if (!d || d > until) continue;
          if (await remember(tx, tenantId, `ASSET_${field}`, a.id, d.toISOString().slice(0, 10))) items.push({ assetId: a.id, code: a.code, field, date: d.toISOString().slice(0, 10) });
        }
      }
      if (items.length) await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'asset.manage'), 'asset.expiring', { count: items.length, items: items.slice(0, 20) });
      return items.length;
    });
  }
}

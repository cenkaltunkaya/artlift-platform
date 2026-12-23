import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../db/prisma.service.js';
import { storeUpload } from '../field/uploads.js';
import { StorageService } from '../storage/storage.service.js';

/** Telefon fotoğrafı istemcide ~512 px kareye küçültülür (birkaç yüz KB); 2 MB üstü reddedilir. */
export const USER_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

/** Arayüzün gösterdiği adres; `v` dosya kimliğidir (fotoğraf değişince önbellek kendiliğinden yenilenir). */
export const userPhotoUrl = (u: { id: string; photoFileId: string | null }) => (u.photoFileId ? `/api/v1/users/${u.id}/photo?v=${u.photoFileId}` : null);

const DAY_S = 86_400;

/** İmzalı adresin imzası: firma + bakan kişi + fotoğrafın sahibi + dosya kimliği + bitiş anı (saniye). */
function photoSignature(secret: string, p: { tenantId: string; viewerId: string; userId: string; fileId: string; exp: number }) {
  return createHmac('sha256', secret).update(`user-photo:${p.tenantId}:${p.viewerId}:${p.userId}:${p.fileId}:${p.exp}`).digest('base64url').slice(0, 32);
}

/**
 * Müşteriye giden personel fotoğrafı adresi (Cenk 23.12.2026, docs/01 "Profil fotoğrafı"): yalnız o kişiye (bakan) ve
 * o firmaya bağlı, 1–2 gün geçerli imza taşır. Bitiş gün başına yuvarlanır; adres gün içinde değişmez (tarayıcı önbelleği).
 */
export function signedUserPhotoUrl(secret: string, p: { tenantId: string; viewerId: string; userId: string; fileId: string }, nowMs = Date.now()) {
  const exp = (Math.floor(nowMs / 1000 / DAY_S) + 2) * DAY_S;
  return `/api/v1/users/${p.userId}/photo?v=${p.fileId}&e=${exp}&s=${photoSignature(secret, { ...p, exp })}`;
}

export function verifyUserPhotoSignature(secret: string, p: { tenantId: string; viewerId: string; userId: string; fileId: string }, e: string | undefined, s: string | undefined, nowMs = Date.now()) {
  if (!e || !s || !/^\d{1,12}$/.test(e)) return false;
  const exp = Number(e);
  if (exp * 1000 <= nowMs) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(photoSignature(secret, { ...p, exp }));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Portal yanıtlarındaki personelin fotoğraf adresi. Yalnız kişiye görünen bir kayıtta (kendi binasının arızası, bakımı,
 * mesajı) yer alan personel için çağrılır; imzasız adresle müşteri tarafı kişi başkasının fotoğrafını açamaz.
 */
@Injectable()
export class StaffPhotoUrls {
  constructor(@Inject(ENV) private readonly env: Env) {}

  for(auth: AuthContext, u: { id: string; photoFileId: string | null } | null | undefined): string | null {
    if (!u?.photoFileId) return null;
    return signedUserPhotoUrl(this.env.ENCRYPTION_KEY, { tenantId: auth.tenantId, viewerId: auth.userId, userId: u.id, fileId: u.photoFileId });
  }
}

/** Personel yöneticisi (kullanıcı düzenleme veya personel kartı yönetimi) başkasının fotoğrafını kaldırabilir. */
const canManageOthers = (auth: AuthContext) => auth.permissions.has('user.update') || auth.permissions.has('staff.manage');

/**
 * Profil fotoğrafı (Cenk 22.12.2026). Kural: herkes yalnız kendi fotoğrafını yükler/değiştirir; personel yöneticisi
 * başkasınınkini yalnız kaldırabilir (uygunsuz fotoğraf). Görme: personel firmadaki herkesinkini görür; müşteri tarafı kişi
 * kendisininkini ve portal yanıtının verdiği imzalı adresle kendi kaydındaki personelinkini (23.12.2026, docs/01 "Profil fotoğrafı").
 */
@Injectable()
export class UserPhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async upload(auth: AuthContext, file: UploadedFile | undefined, ip: string) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    if (!IMAGE_TYPES[file.mimetype] || !matchesImageSignature(file.buffer, file.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (file.size > USER_PHOTO_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { id: true, photoFileId: true } });
      // Dosya adı sunucuda üretilir (yüklenen adın hiçbir parçası depoya girmez).
      const fileId = await storeUpload(tx, this.storage, auth, 'avatars', file, 'profil-fotografi');
      const after = await tx.user.update({ where: { id: auth.userId }, data: { photoFileId: fileId }, select: { id: true, photoFileId: true } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.photo', entityType: 'user', entityId: auth.userId, before, after, ip });
      return { photoUrl: userPhotoUrl(after) };
    });
  }

  async remove(auth: AuthContext, userId: string, ip: string) {
    const self = userId === auth.userId;
    if (!self && (auth.customer || !canManageOthers(auth))) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.user.findUnique({ where: { id: userId }, select: { id: true, photoFileId: true } });
      if (!before) throw Errors.notFound();
      if (!before.photoFileId) return { photoUrl: null };
      const after = await tx.user.update({ where: { id: userId }, data: { photoFileId: null }, select: { id: true, photoFileId: true } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.photo_remove', entityType: 'user', entityId: userId, before, after, ip });
      return { photoUrl: null };
    });
  }

  /**
   * Fotoğraf dosyası. Eski sürüm adresi (v) ya da fotoğrafsız kişi "yok" döner. Müşteri tarafı kişi başkasının fotoğrafını
   * yalnız kendisi için imzalanmış, süresi geçmemiş adresle (e, s) ve yalnız personelin fotoğrafı için açar; aksi 403.
   */
  async read(auth: AuthContext, userId: string, version?: string, signed?: { e?: string; s?: string }) {
    const self = userId === auth.userId;
    const staff = !auth.customer && [...auth.permissions].some((p) => !p.startsWith('portal.'));
    const viaSignature =
      !self && !staff && !!version && verifyUserPhotoSignature(this.env.ENCRYPTION_KEY, { tenantId: auth.tenantId, viewerId: auth.userId, userId, fileId: version }, signed?.e, signed?.s);
    if (!self && !staff && !viaSignature) throw Errors.forbidden();
    const file = await this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findUnique({ where: { id: userId }, select: { photoFileId: true, roleAssignments: { select: { role: { select: { side: true } } } } } });
      if (!u?.photoFileId || (version && version !== u.photoFileId)) return null;
      // İmzalı adres yalnız personel fotoğrafı içindir (başka bir müşterinin fotoğrafı bu yoldan hiç açılmaz).
      if (viaSignature && !u.roleAssignments.some((a) => a.role.side !== 'CUSTOMER')) return null;
      return tx.storedFile.findUnique({ where: { id: u.photoFileId } });
    });
    if (!file) throw Errors.notFound();
    return { mime: file.mime, stream: this.storage.read(file.storageKey) };
  }
}

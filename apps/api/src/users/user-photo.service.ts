import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import { PrismaService } from '../db/prisma.service.js';
import { storeUpload } from '../field/uploads.js';
import { StorageService } from '../storage/storage.service.js';

/** Telefon fotoğrafı istemcide ~512 px kareye küçültülür (birkaç yüz KB); 2 MB üstü reddedilir. */
export const USER_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

/** Arayüzün gösterdiği adres; `v` dosya kimliğidir (fotoğraf değişince önbellek kendiliğinden yenilenir). */
export const userPhotoUrl = (u: { id: string; photoFileId: string | null }) => (u.photoFileId ? `/api/v1/users/${u.id}/photo?v=${u.photoFileId}` : null);

/** Personel yöneticisi (kullanıcı düzenleme veya personel kartı yönetimi) başkasının fotoğrafını kaldırabilir. */
const canManageOthers = (auth: AuthContext) => auth.permissions.has('user.update') || auth.permissions.has('staff.manage');

/**
 * Profil fotoğrafı (Cenk 22.12.2026). Kural: herkes yalnız kendi fotoğrafını yükler/değiştirir; personel yöneticisi
 * başkasınınkini yalnız kaldırabilir (uygunsuz fotoğraf). Görme: personel firmadaki herkesinkini görür; müşteri tarafı kişi
 * yalnız kendisininkini (teknisyen fotoğrafı müşteriye varsayılan olarak gösterilmez, docs/01 "Profil fotoğrafı").
 */
@Injectable()
export class UserPhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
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

  /** Fotoğraf dosyası. Eski sürüm adresi (v) ya da fotoğrafsız kişi "yok" döner. */
  async read(auth: AuthContext, userId: string, version?: string) {
    const self = userId === auth.userId;
    const staff = !auth.customer && [...auth.permissions].some((p) => !p.startsWith('portal.'));
    // Müşteri tarafı kişi başkasının (teknisyen dahil) fotoğrafını göremez: diğer personel uçları gibi 403.
    if (!self && !staff) throw Errors.forbidden();
    const file = await this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findUnique({ where: { id: userId }, select: { photoFileId: true } });
      if (!u?.photoFileId || (version && version !== u.photoFileId)) return null;
      return tx.storedFile.findUnique({ where: { id: u.photoFileId } });
    });
    if (!file) throw Errors.notFound();
    return { mime: file.mime, stream: this.storage.read(file.storageKey) };
  }
}

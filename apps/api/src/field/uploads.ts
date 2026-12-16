import { HttpStatus } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { AppError, Errors } from '../common/errors.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import type { AuthContext } from '../common/request.js';
import type { Tx } from '../db/prisma.service.js';
import type { StorageService } from '../storage/storage.service.js';

export const PHOTO_MAX = 3;
export const FILE_MAX_BYTES = 5 * 1024 * 1024;

/** Saha formu dosyaları: en fazla 3 fotoğraf + isteğe bağlı imza; tür ve boyut denetlenir. */
export function splitUploads(files: UploadedFile[], signerName: string) {
  const signature = files.find((f) => f.fieldname === 'signature');
  const photos = files.filter((f) => f.fieldname === 'photos');
  if (photos.length > PHOTO_MAX) throw Errors.badRequest('TOO_MANY_PHOTOS', { max: PHOTO_MAX });
  for (const f of [...photos, ...(signature ? [signature] : [])]) {
    if (!IMAGE_TYPES[f.mimetype] || !matchesImageSignature(f.buffer, f.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (f.size > FILE_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
  }
  if (signature && signerName.length < 2) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { signerName: 'errors.required' } });
  return { signature, photos };
}

/** Yönetici bilgilendirilmeden kayıt kapanmaz (proje sahibinin kararı, 09.12.2026). */
export function assertManagerInformed(informed: boolean) {
  if (!informed) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { managerInformed: 'errors.manager_informed_required' } });
}

export async function storeUpload(tx: Tx, storage: StorageService, auth: AuthContext, folder: string, f: UploadedFile, name: string) {
  const fileId = uuidv7();
  const key = `${auth.tenantId}/${folder}/${fileId}.${IMAGE_TYPES[f.mimetype]}`;
  await storage.put(key, f.buffer);
  await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name, mime: f.mimetype, size: f.size, uploadedBy: auth.userId } });
  return fileId;
}

/** Herkese açık form bağlantısının anahtarı (tahmin edilemez). */
export const newPublicToken = () => randomBytes(16).toString('base64url');

/** Telefonun bildirdiği bitiş anı: başlangıçtan önce veya gelecekte olamaz. */
export function clampCompletedAt(claimedIso: string, startedAt: Date, now = new Date()) {
  return new Date(Math.min(now.getTime(), Math.max(new Date(claimedIso).getTime(), startedAt.getTime())));
}

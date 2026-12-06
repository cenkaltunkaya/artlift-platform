import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const HIDDEN = new Set(['passwordHash', 'totpSecretEnc', 'refreshHash', 'prevRefreshHash', 'codeHash']);

/** Gizli alanları çıkarır; değişiklik kaydında şifre özeti vb. asla tutulmaz. */
export function redact(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (k, v) => (HIDDEN.has(k) ? undefined : v)),
  ) as Prisma.InputJsonValue;
}

export interface AuditEntry {
  tenantId: string;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string;
}

@Injectable()
export class AuditService {
  /** İşlemle aynı transaction içinde yazılır: işlem geri alınırsa kayıt da oluşmaz. */
  async log(tx: Tx, e: AuditEntry) {
    await tx.auditLog.create({
      data: {
        tenantId: e.tenantId,
        userId: e.userId ?? null,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        before: redact(e.before),
        after: redact(e.after),
        ip: e.ip ?? '',
      },
    });
  }
}

import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { MATERIAL_PRICE_IMPORT_COLUMNS, parseDecimalText, searchKey, type materialBulkPriceSchema } from '@artlift/shared';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { buildXlsx } from '../common/xlsx.js';
import { PrismaService } from '../db/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { readTable } from '../import/table.js';
import { canViewCost } from './views.js';

type BulkInput = z.output<typeof materialBulkPriceSchema>;
type UploadedFile = { buffer: Buffer; originalname: string; size: number };
const MAX_ROWS = 5000;
const text = (d: Prisma.Decimal | null) => (d === null ? null : d.toFixed(2));

/**
 * Denetim 24.12.2026 (urun-04): malzeme fiyatlarını topluca güncelleme (yüzdeyle ya da Excel'den kod + yeni fiyat).
 * Alış fiyatı iç bilgidir: maliyet izni olmayan kişi alış fiyatını değiştiremez, yanıtta da görmez.
 */
@Injectable()
export class MaterialPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async bulk(auth: AuthContext, input: BulkInput, ip: string) {
    const withCost = canViewCost(auth);
    if (input.target !== 'SALE' && !withCost) throw Errors.forbidden();
    const factor = new Prisma.Decimal(100).plus(input.percent).div(100);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const rows = await tx.material.findMany({
          where: { archivedAt: null, ...(input.materialIds?.length ? { id: { in: input.materialIds } } : {}), ...(input.category ? { category: { equals: input.category, mode: 'insensitive' as const } } : {}) },
          select: { id: true, code: true, name: true, salePrice: true, purchasePrice: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        const changes = rows
          .map((m) => {
            const sale = input.target !== 'PURCHASE' && m.salePrice ? m.salePrice.times(factor).toDecimalPlaces(2) : null;
            const purchase = input.target !== 'SALE' && m.purchasePrice ? m.purchasePrice.times(factor).toDecimalPlaces(2) : null;
            return { m, sale, purchase };
          })
          .filter((c) => c.sale || c.purchase);
        const view = (c: (typeof changes)[number]) => ({
          id: c.m.id,
          code: c.m.code,
          name: c.m.name,
          ...(c.sale ? { salePrice: { old: text(c.m.salePrice), new: text(c.sale) } } : {}),
          ...(c.purchase && withCost ? { purchasePrice: { old: text(c.m.purchasePrice), new: text(c.purchase) } } : {}),
        });
        const result = { matched: rows.length, toUpdate: changes.length, noPrice: rows.length - changes.length, sample: changes.slice(0, 20).map(view) };
        if (input.preview) return { ...result, updated: 0 };
        for (const c of changes)
          await tx.material.update({ where: { id: c.m.id }, data: { ...(c.sale ? { salePrice: c.sale } : {}), ...(c.purchase ? { purchasePrice: c.purchase } : {}), version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'material.bulk_price',
          entityType: 'material',
          after: { target: input.target, percent: input.percent, category: input.category ?? null, selected: input.materialIds?.length ?? null, updated: changes.length, sample: changes.slice(0, 50).map((c) => ({ code: c.m.code, sale: c.sale ? [text(c.m.salePrice), text(c.sale)] : undefined, purchase: c.purchase ? [text(c.m.purchasePrice), text(c.purchase)] : undefined })) },
          ip,
        });
        return { ...result, updated: changes.length };
      },
      { timeoutMs: 120_000 },
    );
  }

  template(): Buffer {
    return buildXlsx('Fiyatlar', [[...MATERIAL_PRICE_IMPORT_COLUMNS]], [16, 36, 18, 18]);
  }

  /** Excel: Kod + yeni alış / satış fiyatı. Boş hücre o fiyatı değiştirmez. `commit` değilse yalnız önizleme. */
  async importPrices(auth: AuthContext, file: UploadedFile | undefined, commit: boolean, ip: string) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    const table = await readTable(file);
    const col = (names: string[]) => table.headers.find((h) => names.includes(searchKey(h)));
    const codeCol = col(['kod', 'malzeme kodu', 'stok kodu']);
    const saleCol = col(['yeni satis fiyati', 'satis fiyati']);
    const purchaseCol = col(['yeni alis fiyati', 'alis fiyati']);
    if (!codeCol || (!saleCol && !purchaseCol)) throw Errors.badRequest('IMPORT_UNKNOWN_FORMAT', { file: file.originalname });
    if (table.rows.length > MAX_ROWS) throw Errors.badRequest('IMPORT_TOO_MANY_ROWS', { max: MAX_ROWS });
    const withCost = canViewCost(auth);
    const errors: { row: number; column: string; messageKey: string }[] = [];
    const wanted = new Map<string, { row: number; sale: number | null; purchase: number | null }>();
    for (const r of table.rows) {
      const raw = r[codeCol];
      const code = raw === null || raw === undefined ? '' : String(raw).trim();
      if (!code) continue;
      const num = (c: string | undefined) => {
        if (!c) return null;
        const v = parseDecimalText(r[c]);
        if (v === 'invalid' || (v !== null && (v < 0 || v > 1_000_000_000))) {
          errors.push({ row: r.__row, column: c, messageKey: 'errors.invalid_number' });
          return null;
        }
        return v === null ? null : Math.round(v * 100) / 100;
      };
      if (wanted.has(code.toUpperCase())) errors.push({ row: r.__row, column: codeCol, messageKey: 'errors.duplicate_item' });
      wanted.set(code.toUpperCase(), { row: r.__row, sale: num(saleCol), purchase: withCost ? num(purchaseCol) : null });
    }
    if (commit && errors.length) throw Errors.badRequest('IMPORT_HAS_ERRORS', { count: errors.length });
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const mats = await tx.material.findMany({ where: { archivedAt: null }, select: { id: true, code: true, name: true, salePrice: true, purchasePrice: true } });
        const byCode = new Map(mats.map((m) => [m.code.toUpperCase(), m]));
        const notFound: { row: number; code: string }[] = [];
        const changes: { m: (typeof mats)[number]; sale: Prisma.Decimal | null; purchase: Prisma.Decimal | null }[] = [];
        let unchanged = 0;
        for (const [code, w] of wanted) {
          const m = byCode.get(code);
          if (!m) {
            notFound.push({ row: w.row, code });
            continue;
          }
          const sale = w.sale !== null && !(m.salePrice && m.salePrice.equals(w.sale)) ? new Prisma.Decimal(w.sale) : null;
          const purchase = w.purchase !== null && !(m.purchasePrice && m.purchasePrice.equals(w.purchase)) ? new Prisma.Decimal(w.purchase) : null;
          if (sale || purchase) changes.push({ m, sale, purchase });
          else unchanged++;
        }
        const result = {
          total: wanted.size,
          toUpdate: changes.length,
          unchanged,
          notFound,
          errors,
          purchaseIgnored: !withCost && !!purchaseCol,
          sample: changes.slice(0, 20).map((c) => ({
            code: c.m.code,
            name: c.m.name,
            ...(c.sale ? { salePrice: { old: text(c.m.salePrice), new: text(c.sale) } } : {}),
            ...(c.purchase ? { purchasePrice: { old: text(c.m.purchasePrice), new: text(c.purchase) } } : {}),
          })),
        };
        if (!commit) return { ...result, updated: 0 };
        for (const c of changes)
          await tx.material.update({ where: { id: c.m.id }, data: { ...(c.sale ? { salePrice: c.sale } : {}), ...(c.purchase ? { purchasePrice: c.purchase } : {}), version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'material.price_import', entityType: 'import', after: { file: file.originalname, updated: changes.length, unchanged, notFound: notFound.length }, ip });
        return { ...result, updated: changes.length };
      },
      { timeoutMs: 120_000 },
    );
  }
}

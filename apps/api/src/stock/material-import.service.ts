import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import {
  MATERIAL_IMPORT_COLUMNS,
  MATERIAL_RECEIPT_NAME_MAX,
  MATERIAL_WARRANTY_MAX_YEARS,
  parseDecimalText, searchKey, UNIT_ALIASES, type StockUnit } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { readTable, type Cell } from '../import/table.js';
import { allocateMaterialCodes, canonicalCategories } from './materials.service.js';
import { defaultDepot } from './depots.service.js';
import { StockService } from './stock.service.js';
import { canViewCost, materialSearch } from './views.js';
import { buildXlsx } from '../common/xlsx.js';

export type UploadedFile = { buffer: Buffer; originalname: string; size: number };

export const MATERIAL_IMPORT_MAX_ROWS = 5000;

type Field =
  | 'code'
  | 'name'
  | 'category'
  | 'unit'
  | 'brand'
  | 'barcode'
  | 'purchasePrice'
  | 'salePrice'
  | 'vatRate'
  | 'criticalLevel'
  | 'opening'
  | 'accountingCode'
  | 'receiptName'
  | 'warrantyYears'
  | 'showInField'
  | 'defaultSupplier'
  | 'shelfLocation'
  | 'reorderQuantity';
/** MATERIAL_IMPORT_COLUMNS ile aynı sırada. Son yedi sütun isteğe bağlıdır (eski şablonlar da kabul edilir). */
const FIELDS: Field[] = [
  'code',
  'name',
  'category',
  'unit',
  'brand',
  'barcode',
  'purchasePrice',
  'salePrice',
  'vatRate',
  'criticalLevel',
  'opening',
  'accountingCode',
  'receiptName',
  'warrantyYears',
  'showInField',
  'defaultSupplier',
  'shelfLocation',
  'reorderQuantity',
];
/** Başlık (sadeleştirilmiş) → alan. Şablondaki başlıklar ve sık kullanılan yazımlar. */
const HEADERS: Record<string, Field> = {
  ...Object.fromEntries(MATERIAL_IMPORT_COLUMNS.map((h, i) => [searchKey(h), FIELDS[i]!])),
  'malzeme kodu': 'code',
  'stok kodu': 'code',
  'malzeme adi': 'name',
  'stok adi': 'name',
  'kdv orani': 'vatRate',
  'kdv %': 'vatRate',
  'kritik stok': 'criticalLevel',
  'acilis miktari': 'opening',
  miktar: 'opening',
  'parasut id': 'accountingCode',
  'garanti': 'warrantyYears',
  'garanti yil': 'warrantyYears',
  'bakimda goster': 'showInField',
  'ariza ve bakim listesinde goster': 'showInField',
  tedarikci: 'defaultSupplier',
  raf: 'shelfLocation',
  'siparis miktari': 'reorderQuantity',
};

/** "Evet / E / X / 1 / true" → işaretli; boş → işaretsiz; başka değer hata. */
const YES = new Set(['evet', 'e', 'x', '1', 'true', 'yes', 'var']);
const NO = new Set(['hayir', 'h', '0', 'false', 'no', 'yok']);

interface ParsedRow {
  row: number;
  code: string | null;
  name: string;
  category: string | null;
  unit: StockUnit;
  brand: string | null;
  barcode: string | null;
  purchasePrice: number | null;
  salePrice: number | null;
  vatRate: number | null;
  criticalLevel: number | null;
  opening: number | null;
  accountingCode: string | null;
  receiptName: string | null;
  warrantyYears: number | null;
  showInField: boolean;
  defaultSupplier: string | null;
  shelfLocation: string | null;
  reorderQuantity: number | null;
}
interface RowError {
  row: number;
  column: string;
  messageKey: string;
}

const str = (c: Cell | undefined, max: number) => {
  if (c === null || c === undefined) return null;
  const s = (c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Malzeme kataloğunu Excel'den yükleme. İki adım: önizleme (yazmaz) ve kaydet (aynı dosya tekrar gönderilir).
 * Sistemde zaten olan kodlar atlanır; açılış miktarı varsayılan merkez depoya SAYIM hareketiyle girer.
 */
@Injectable()
export class MaterialImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
  ) {}

  template(): Buffer {
    return buildXlsx('Malzemeler', [[...MATERIAL_IMPORT_COLUMNS]], [14, 36, 18, 10, 16, 16, 12, 12, 8, 12, 24, 16, 20, 12, 22, 22, 10, 20]);
  }

  async preview(auth: AuthContext, file: UploadedFile | undefined) {
    const { rows, errors } = await this.parse(file);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const { skipped, fresh } = await this.split(tx, rows);
      return {
        total: rows.length,
        toCreate: fresh.length,
        withOpening: fresh.filter((r) => r.opening).length,
        skipped: skipped.map((r) => ({ row: r.row, code: r.code })),
        errors,
        sample: fresh.slice(0, 20).map((r) => ({ row: r.row, code: r.code, name: r.name, category: r.category, unit: r.unit, openingQuantity: r.opening })),
      };
    });
  }

  async commit(auth: AuthContext, file: UploadedFile | undefined, ip: string) {
    const { rows, errors } = await this.parse(file);
    if (errors.length) throw Errors.badRequest('IMPORT_HAS_ERRORS', { count: errors.length });
    const withCost = canViewCost(auth);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const { skipped, fresh, taken } = await this.split(tx, rows);
        const auto = await allocateMaterialCodes(tx, auth.tenantId, fresh.filter((r) => !r.code).length, taken);
        const categories = await canonicalCategories(tx, fresh.map((r) => r.category));
        const data: (Prisma.MaterialCreateManyInput & { opening: number | null })[] = fresh.map((r) => {
          const code = r.code ?? auto.shift()!;
          return {
            id: uuidv7(),
            tenantId: auth.tenantId,
            code,
            name: r.name,
            category: r.category ? categories.get(r.category)! : null,
            unit: r.unit,
            brand: r.brand,
            barcode: r.barcode,
            purchasePrice: withCost ? r.purchasePrice : null,
            salePrice: r.salePrice,
            vatRate: r.vatRate,
            criticalLevel: r.criticalLevel,
            accountingCode: r.accountingCode,
            receiptName: r.receiptName,
            warrantyYears: r.warrantyYears,
            showInField: r.showInField,
            defaultSupplier: r.defaultSupplier,
            shelfLocation: r.shelfLocation,
            reorderQuantity: r.reorderQuantity,
            search: materialSearch({ ...r, code }),
            opening: r.opening,
          };
        });
        await tx.material.createMany({ data: data.map(({ opening: _o, ...m }) => m) });
        const openings = data.filter((d) => d.opening && d.opening > 0);
        let openingMovement: string | null = null;
        if (openings.length) {
          const depot = await defaultDepot(tx);
          if (!depot) throw Errors.badRequest('DEPOT_NOT_FOUND');
          const r = await this.stock.countInTx(
            tx,
            auth,
            { depotId: depot.id, reason: '', lines: openings.map((o) => ({ materialId: o.id!, countedQuantity: o.opening! })) },
            ip,
            { reason: 'Açılış (Excel)', action: 'stock.opening' },
          );
          openingMovement = r.movement?.number ?? null;
        }
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'material.import',
          entityType: 'import',
          after: { file: file?.originalname, created: data.length, skipped: skipped.length, openingMovement },
          ip,
        });
        return { created: data.length, skipped: skipped.length, openingMovement };
      },
      { timeoutMs: 120_000 },
    );
  }

  /**
   * Sistemde olan kodlar atlanır. Kodsuz satır, aynı adlı malzeme varsa atlanır: aynı dosya
   * ikinci kez yüklenince mükerrer kart açılmaz.
   */
  private async split(tx: Tx, rows: ParsedRow[]) {
    const existing = await tx.material.findMany({ select: { code: true, name: true } });
    const taken = new Set(existing.map((m) => m.code.toUpperCase()));
    const names = new Set(existing.map((m) => searchKey(m.name)));
    const exists = (r: ParsedRow) => (r.code ? taken.has(r.code.toUpperCase()) : names.has(searchKey(r.name)));
    const skipped = rows.filter(exists);
    const fresh = rows.filter((r) => !exists(r));
    for (const r of fresh) if (r.code) taken.add(r.code.toUpperCase());
    return { skipped, fresh, taken };
  }

  private async parse(file: UploadedFile | undefined) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    const table = await readTable(file);
    const map = new Map<Field, string>();
    for (const h of table.headers) {
      const f = HEADERS[h];
      if (f && !map.has(f)) map.set(f, h);
    }
    if (!map.has('name')) throw Errors.badRequest('IMPORT_UNKNOWN_FORMAT', { file: file.originalname });
    if (table.rows.length > MATERIAL_IMPORT_MAX_ROWS) throw Errors.badRequest('IMPORT_TOO_MANY_ROWS', { max: MATERIAL_IMPORT_MAX_ROWS });

    const errors: RowError[] = [];
    const rows: ParsedRow[] = [];
    const seen = new Map<string, number>();
    const label = (f: Field) => MATERIAL_IMPORT_COLUMNS[FIELDS.indexOf(f)]!;
    for (const r of table.rows) {
      const cell = (f: Field) => (map.has(f) ? r[map.get(f)!] : null);
      const err = (f: Field, key: string) => errors.push({ row: r.__row, column: label(f), messageKey: key });
      const num = (f: Field, max: number) => {
        const v = parseDecimalText(cell(f));
        if (v === 'invalid' || (v !== null && (v < 0 || v > max))) {
          err(f, 'errors.invalid_number');
          return null;
        }
        return v;
      };
      const name = str(cell('name'), 200);
      const code = str(cell('code'), 40);
      if (!name) {
        // Tamamen boş görünen satırlar (yalnızca biçim) atlanır.
        if (FIELDS.some((f) => str(cell(f), 1))) err('name', 'errors.required');
        continue;
      }
      const unitText = str(cell('unit'), 20);
      const unit = unitText ? UNIT_ALIASES[searchKey(unitText).replace(/\.$/, '')] : 'PIECE';
      if (!unit) err('unit', 'errors.invalid_unit');
      const receiptName = str(cell('receiptName'), 1000);
      if (receiptName && receiptName.length > MATERIAL_RECEIPT_NAME_MAX) err('receiptName', 'errors.too_long');
      const warranty = num('warrantyYears', MATERIAL_WARRANTY_MAX_YEARS);
      if (warranty !== null && !Number.isInteger(warranty)) err('warrantyYears', 'errors.invalid_number');
      const showText = str(cell('showInField'), 20);
      const showKey = showText ? searchKey(showText) : '';
      if (showKey && !YES.has(showKey) && !NO.has(showKey)) err('showInField', 'errors.invalid');
      if (code) {
        const prev = seen.get(code.toUpperCase());
        if (prev) err('code', 'errors.duplicate_item');
        seen.set(code.toUpperCase(), r.__row);
      }
      rows.push({
        row: r.__row,
        code,
        name,
        category: str(cell('category'), 80),
        unit: unit ?? 'PIECE',
        brand: str(cell('brand'), 80),
        barcode: str(cell('barcode'), 60),
        purchasePrice: num('purchasePrice', 1_000_000_000),
        salePrice: num('salePrice', 1_000_000_000),
        vatRate: num('vatRate', 100),
        criticalLevel: num('criticalLevel', 1_000_000),
        opening: num('opening', 1_000_000),
        accountingCode: str(cell('accountingCode'), 60),
        receiptName: receiptName ? receiptName.slice(0, MATERIAL_RECEIPT_NAME_MAX) : null,
        warrantyYears: warranty,
        showInField: YES.has(showKey),
        defaultSupplier: str(cell('defaultSupplier'), 120),
        shelfLocation: str(cell('shelfLocation'), 40),
        reorderQuantity: num('reorderQuantity', 1_000_000),
      });
    }
    return { rows, errors };
  }
}

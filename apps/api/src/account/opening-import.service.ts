import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { parseAmountCell, searchKey, type OpeningMapping, type OpeningRowStatus } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { readTable, type Cell } from '../import/table.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AccountService } from './account.service.js';
import { D, day, lockCustomer, money, REF, SEQ } from './ledger.js';

export const OPENING_MAX_ROWS = 5000;
export const OPENING_FILE_MAX = 5 * 1024 * 1024;

export interface OpeningRow {
  row: number;
  code: string | null;
  name: string | null;
  taxNumber: string | null;
  /** İşaretli bakiye: + borçlu, − alacaklı */
  amount: string | null;
  status: OpeningRowStatus;
  customerId: string | null;
  customerName: string | null;
  /** Ek bilgi: AMBIGUOUS_TAX, AMBIGUOUS_NAME, DUPLICATE_IN_FILE, INVALID_AMOUNT */
  note: string | null;
  entryId: string | null;
  entryNumber: string | null;
}

/** Unvan karşılaştırması: kırpılmış, boşlukları tekleştirilmiş, Türkçe büyük harf ("birebir aynısı"). */
const nameKey = (v: string) => v.trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');
const digits = (v: string) => v.replace(/\D/g, '');
const cellText = (c: Cell | undefined): string | null => {
  if (c === null || c === undefined) return null;
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  const s = String(c).trim();
  return s || null;
};

/** Başlıklardan tahmini eşleme (BAYT biçimi bilinmediği için yalnızca öneri; kullanıcı seçer ve hatırlanır). */
function guessMapping(headers: string[]): Partial<OpeningMapping> {
  const find = (...names: string[]) => headers.find((h) => names.includes(h)) ?? headers.find((h) => names.some((n) => h.includes(n))) ?? null;
  const balance = find('bakiye', 'net bakiye', 'kalan', 'balance');
  return {
    code: find('cari kodu', 'cari kod', 'hesap kodu', 'kod', 'code'),
    name: find('unvan', 'cari unvani', 'cari adi', 'hesap adi', 'firma', 'ad', 'name'),
    taxNumber: find('vergi no', 'vergi numarasi', 'vkn', 'tckn', 'vergi kimlik no', 'tax number'),
    balance,
    debit: balance ? null : find('borc', 'borc toplami', 'debit'),
    credit: balance ? null : find('alacak', 'alacak toplami', 'credit'),
  };
}

/**
 * Açılış Fişi yüklemesi (sahibin kararı, 16.12.2026): BAYT'tan alınan bakiye Excel'i → sütun eşleme (hatırlanır) →
 * açılış tarihi → önizleme → onay. Eşleşme sırası cari kodu → vergi no → unvanın birebir aynısı. Eşleşmeyen satır listede
 * kalır, elle eşleştirilir veya atlanır (sessizce atlanan satır yok). Bir cariye ikinci Açılış Fişi yazılmaz.
 */
@Injectable()
export class OpeningImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly account: AccountService,
  ) {}

  private view(i: Prisma.OpeningImportGetPayload<object>, extra: { suggestedMapping?: Partial<OpeningMapping> | null } = {}) {
    const rows = (i.rows ?? []) as unknown as OpeningRow[];
    const raw = (i.raw ?? []) as unknown as Record<string, unknown>[];
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    const total = rows.reduce((s, r) => (r.amount && ['MATCHED_CODE', 'MATCHED_TAX', 'MATCHED_NAME', 'MANUAL', 'WRITTEN'].includes(r.status) ? s.plus(D(r.amount)) : s), D(0));
    return {
      id: i.id,
      number: i.number,
      fileName: i.fileName,
      status: i.status,
      headers: i.headers as string[],
      sample: raw.slice(0, 5),
      rowCount: raw.length,
      mapping: i.mapping,
      openingDate: i.openingDate ? day(i.openingDate) : null,
      rows,
      counts,
      matchedTotal: money(total),
      committedAt: i.committedAt,
      createdAt: i.createdAt,
      version: i.version,
      ...extra,
    };
  }

  /** Dosyayı okur, ham satırları saklar; son kullanılan eşleme (yoksa tahmin) önerilir. */
  async upload(auth: AuthContext, file: { buffer: Buffer; originalname: string; size: number; mimetype: string } | undefined, ip: string) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    if (file.size > OPENING_FILE_MAX) throw Errors.badRequest('FILE_TOO_LARGE');
    const table = await readTable(file);
    if (table.rows.length > OPENING_MAX_ROWS) throw Errors.badRequest('IMPORT_TOO_MANY_ROWS', { max: OPENING_MAX_ROWS });
    const headers = table.headers.filter(Boolean);
    const raw = table.rows.map((r) => {
      const o: Record<string, string | number | null> = { __row: r.__row };
      for (const h of headers) {
        const c = r[h];
        o[h] = typeof c === 'number' ? c : cellText(c);
      }
      return o;
    });
    const remembered = await this.settings.openingMapping(auth.tenantId);
    const usable = remembered && Object.values(remembered).every((v) => !v || headers.includes(v)) ? remembered : null;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const id = uuidv7();
      const fileId = uuidv7();
      const ext = file.originalname.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv';
      const key = `${auth.tenantId}/opening/${fileId}.${ext}`;
      await this.storage.put(key, file.buffer);
      await tx.storedFile.create({ data: { id: fileId, tenantId: auth.tenantId, storageKey: key, name: file.originalname.slice(0, 200), mime: file.mimetype || 'application/octet-stream', size: file.size, uploadedBy: auth.userId } });
      const number = await nextDocumentNumber(tx, auth.tenantId, SEQ.opening[0], SEQ.opening[1]);
      const i = await tx.openingImport.create({
        data: { id, tenantId: auth.tenantId, number, fileId, fileName: file.originalname.slice(0, 200), headers, raw: raw as Prisma.InputJsonValue, createdById: auth.userId },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.opening_upload', entityType: 'opening_import', entityId: id, after: { number, file: file.originalname, rows: raw.length }, ip });
      return this.view(i, { suggestedMapping: usable ?? guessMapping(headers) });
    });
  }

  list(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) =>
      (await tx.openingImport.findMany({ orderBy: { createdAt: 'desc' }, take: 50 })).map((i) => {
        const v = this.view(i);
        return { id: v.id, number: v.number, fileName: v.fileName, status: v.status, openingDate: v.openingDate, rowCount: v.rowCount, counts: v.counts, matchedTotal: v.matchedTotal, committedAt: v.committedAt, createdAt: v.createdAt };
      }),
    );
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const i = await tx.openingImport.findUnique({ where: { id } });
      if (!i) throw Errors.notFound();
      return this.view(i);
    });
  }

  private async activeOpenings(tx: Tx) {
    return new Set((await tx.accountEntry.findMany({ where: { refType: REF.opening, reversedById: null }, select: { refId: true } })).map((e) => e.refId!));
  }

  /** Önizleme sunucuda hesaplanır; eşleme firma ayarında hatırlanır. Elle eşleştirmeler yeni önizlemede sıfırlanır. */
  async preview(auth: AuthContext, id: string, mapping: OpeningMapping, openingDate: string, ip: string) {
    const headersOf = await this.prisma.tx(auth.tenantId, (tx) => tx.openingImport.findUnique({ where: { id }, select: { headers: true, status: true } }));
    if (!headersOf) throw Errors.notFound();
    const headers = headersOf.headers as string[];
    for (const v of Object.values(mapping)) if (v && !headers.includes(v)) throw Errors.badRequest('OPENING_COLUMN_NOT_FOUND', { column: v });
    await this.settings.writeOpeningMapping(auth.tenantId, mapping);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const i = await tx.openingImport.findUniqueOrThrow({ where: { id } });
      const raw = i.raw as unknown as Record<string, string | number | null>[];
      const customers = await tx.customer.findMany({ where: { status: 'ACTIVE', archivedAt: null }, select: { id: true, name: true, code: true, taxNumber: true } });
      const byCode = new Map<string, (typeof customers)[number]>();
      const byTax = new Map<string, (typeof customers)[number][]>();
      const byName = new Map<string, (typeof customers)[number][]>();
      for (const c of customers) {
        if (c.code) byCode.set(c.code.trim().toUpperCase(), c);
        if (c.taxNumber) byTax.set(digits(c.taxNumber), [...(byTax.get(digits(c.taxNumber)) ?? []), c]);
        byName.set(nameKey(c.name), [...(byName.get(nameKey(c.name)) ?? []), c]);
      }
      const opened = await this.activeOpenings(tx);
      const used = new Set<string>();
      const rows: OpeningRow[] = raw.map((r) => {
        const code = mapping.code ? cellText(r[mapping.code] as Cell) : null;
        const name = mapping.name ? cellText(r[mapping.name] as Cell) : null;
        const taxNumber = mapping.taxNumber ? cellText(r[mapping.taxNumber] as Cell) : null;
        const base = { row: Number(r.__row), code, name, taxNumber, customerId: null, customerName: null, note: null, entryId: null, entryNumber: null };
        let amount: string | null;
        if (mapping.balance) {
          const a = parseAmountCell(r[mapping.balance]);
          amount = a === 'invalid' ? 'invalid' : a;
        } else {
          const d = mapping.debit ? parseAmountCell(r[mapping.debit]) : null;
          const c = mapping.credit ? parseAmountCell(r[mapping.credit]) : null;
          amount = d === 'invalid' || c === 'invalid' ? 'invalid' : d === null && c === null ? null : D(d ?? '0').minus(D(c ?? '0')).toFixed(2);
        }
        if (amount === 'invalid' || amount === null) return { ...base, amount: null, status: 'INVALID' as const, note: 'INVALID_AMOUNT' };
        const row = { ...base, amount };
        let match: (typeof customers)[number] | null = null;
        let status: OpeningRowStatus = 'UNMATCHED';
        let note: string | null = null;
        if (code && byCode.has(code.toUpperCase())) {
          match = byCode.get(code.toUpperCase())!;
          status = 'MATCHED_CODE';
        } else if (taxNumber && digits(taxNumber).length >= 10 && byTax.has(digits(taxNumber))) {
          const list = byTax.get(digits(taxNumber))!;
          if (list.length === 1) {
            match = list[0]!;
            status = 'MATCHED_TAX';
          } else note = 'AMBIGUOUS_TAX';
        } else if (name && byName.has(nameKey(name))) {
          const list = byName.get(nameKey(name))!;
          if (list.length === 1) {
            match = list[0]!;
            status = 'MATCHED_NAME';
          } else note = 'AMBIGUOUS_NAME';
        }
        if (D(amount).isZero()) return { ...row, status: 'ZERO' as const, customerId: match?.id ?? null, customerName: match?.name ?? null };
        if (!match) return { ...row, status: 'UNMATCHED' as const, note };
        if (opened.has(match.id)) return { ...row, status: 'ALREADY' as const, customerId: match.id, customerName: match.name };
        if (used.has(match.id)) return { ...row, status: 'UNMATCHED' as const, note: 'DUPLICATE_IN_FILE' };
        used.add(match.id);
        return { ...row, status, customerId: match.id, customerName: match.name };
      });
      const updated = await tx.openingImport.update({
        where: { id },
        data: { mapping: mapping as Prisma.InputJsonValue, openingDate: new Date(`${openingDate}T00:00:00Z`), rows: rows as unknown as Prisma.InputJsonValue, status: i.status === 'COMMITTED' ? 'COMMITTED' : 'PREVIEWED', version: { increment: 1 } },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.opening_preview', entityType: 'opening_import', entityId: id, after: { mapping, openingDate, counts: this.view(updated).counts }, ip });
      return this.view(updated);
    });
  }

  /** Eşleşmeyen satırı elle bir cariye bağlar veya atlar. */
  async setRow(auth: AuthContext, id: string, rowNo: number, input: { customerId?: string; skip?: boolean }, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const i = await tx.openingImport.findUnique({ where: { id } });
      if (!i) throw Errors.notFound();
      if (i.status === 'DRAFT') throw Errors.conflict('OPENING_NOT_PREVIEWED');
      const rows = i.rows as unknown as OpeningRow[];
      const r = rows.find((x) => x.row === rowNo);
      if (!r) throw Errors.notFound();
      if (['WRITTEN', 'ALREADY', 'ZERO', 'INVALID'].includes(r.status)) throw Errors.conflict('OPENING_ROW_LOCKED');
      if (input.skip) {
        Object.assign(r, { status: 'SKIPPED', customerId: null, customerName: null });
      } else {
        const c = await tx.customer.findUnique({ where: { id: input.customerId! }, select: { id: true, name: true, status: true, archivedAt: true } });
        if (!c || c.archivedAt) throw Errors.notFound();
        if (c.status !== 'ACTIVE') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
        if ((await this.activeOpenings(tx)).has(c.id)) throw Errors.conflict('OPENING_EXISTS');
        if (rows.some((x) => x.row !== rowNo && x.customerId === c.id && ['MATCHED_CODE', 'MATCHED_TAX', 'MATCHED_NAME', 'MANUAL'].includes(x.status))) throw Errors.conflict('OPENING_CUSTOMER_IN_OTHER_ROW');
        Object.assign(r, { status: 'MANUAL', customerId: c.id, customerName: c.name, note: null });
      }
      const updated = await tx.openingImport.update({ where: { id }, data: { rows: rows as unknown as Prisma.InputJsonValue, version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.opening_row', entityType: 'opening_import', entityId: id, after: { row: rowNo, ...input }, ip });
      return this.view(updated);
    });
  }

  /**
   * Onay: eşleşen (ve elle eşleştirilen) her cariye tek "Açılış Fişi" aynı işlemde yazılır. Tekrar onay yalnızca yeni
   * eşleştirilen satırları yazar; o arada açılışı olan cari "zaten var" olur. Eşleşmeyen satırlar listede kalır.
   */
  async commit(auth: AuthContext, id: string, ip: string) {
    const locale = await this.account.locale(auth.tenantId);
    return this.account.run(
      auth.tenantId,
      async (tx) => {
        const i = await tx.openingImport.findUnique({ where: { id } });
        if (!i) throw Errors.notFound();
        if (i.status === 'DRAFT' || !i.openingDate) throw Errors.conflict('OPENING_NOT_PREVIEWED');
        // Aynı yüklemenin eşzamanlı iki onayı birbirini beklesin.
        await tx.$queryRaw`SELECT id FROM opening_import WHERE id = ${id}::uuid FOR UPDATE`;
        const rows = (await tx.openingImport.findUniqueOrThrow({ where: { id } })).rows as unknown as OpeningRow[];
        const date = day(i.openingDate);
        let written = 0;
        let already = 0;
        for (const r of rows) {
          if (!['MATCHED_CODE', 'MATCHED_TAX', 'MATCHED_NAME', 'MANUAL'].includes(r.status) || !r.customerId || !r.amount) continue;
          await lockCustomer(tx, r.customerId);
          if (await tx.accountEntry.count({ where: { refType: REF.opening, refId: r.customerId, reversedById: null } })) {
            r.status = 'ALREADY';
            already++;
            continue;
          }
          const e = await this.account.writeOpening(tx, { tenantId: auth.tenantId, userId: auth.userId, locale }, r.customerId, date, D(r.amount), i.number);
          Object.assign(r, { status: 'WRITTEN', entryId: e.id, entryNumber: e.number });
          written++;
        }
        const updated = await tx.openingImport.update({ where: { id }, data: { rows: rows as unknown as Prisma.InputJsonValue, status: 'COMMITTED', committedAt: new Date(), version: { increment: 1 } } });
        const v = this.view(updated);
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.opening_commit', entityType: 'opening_import', entityId: id, after: { number: i.number, openingDate: date, written, already, counts: v.counts }, ip });
        return { ...v, written, already };
      },
      120_000,
    );
  }
}

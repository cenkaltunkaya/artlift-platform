import { v7 as uuidv7 } from 'uuid';
import { istanbulDate, type AccountEntryKind, type AccountSettings, type EntryDirection, type InvoiceStatus } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { pdfMessages } from '../maintenance/maintenance.pdf.js';

/**
 * Cari defteri (Aşama 10). Satırlar silinmez/değiştirilmez (veritabanı tetikleyicisi); hata ters kayıtla düzeltilir.
 * Bir cariye yazan her işlem önce cari satırını kilitler (FOR UPDATE): eşzamanlı iki tahsilat/borç aynı açık borcu
 * iki kez kapatamaz, bakiye ve eşleştirme tutarlı kalır.
 */
export type Dec = Prisma.Decimal;
export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v.toString());
export const ZERO = new Prisma.Decimal(0);
export const money = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(2));
export const day = (d: Date) => d.toISOString().slice(0, 10);
export const toDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const todayIso = () => istanbulDate(new Date());
export function addDaysIso(iso: string, n: number) {
  const d = toDay(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return day(d);
}

export const SEQ = {
  entry: ['ACCOUNT_ENTRY', 'CH'],
  receipt: ['PAYMENT_RECEIPT', 'MKB'],
  export: ['ACCOUNT_EXPORT', 'AKT'],
  opening: ['OPENING_IMPORT', 'ACL'],
} as const;

/** Kaynak kayıt türleri (account_entry.ref_type). */
export const REF = {
  maintenance: 'MAINTENANCE',
  quote: 'QUOTE',
  workOrder: 'WORK_ORDER',
  workOrderPartial: 'WORK_ORDER_PARTIAL',
  opening: 'CUSTOMER_OPENING',
  payment: 'PAYMENT',
  reversal: 'REVERSAL',
  /** Elle borç/alacağın tekrar gönderim anahtarı (clientId) */
  manual: 'MANUAL',
  /** Dönemli elle bakım borcu: cari + asansör + dönemden türetilen anahtar (aynı dönem için tek etkin satır) */
  manualMaintenance: 'MANUAL_MAINTENANCE',
} as const;

/** Sunucu metni (cari hareketi açıklaması vb.): firmanın dilinde, çeviri dosyasından ({ad} yer tutucuları). */
export function serverText(locale: string, key: string, params: Record<string, string> = {}) {
  const t = pdfMessages(locale);
  const tpl = t[key] ?? key;
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? '');
}

export async function lockCustomer(tx: Tx, customerId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM customer WHERE id = ${customerId}::uuid FOR NO KEY UPDATE`;
  if (!rows.length) throw Errors.notFound();
}

/**
 * Borç yazma sınırı: carinin Açılış Fişi tarihi, yoksa firmanın cari başlangıç tarihi. Bu tarihten önce tamamlanan
 * işler kendiliğinden borç yazılmaz (geçmiş borç BAYT bakiyesiyle Açılış Fişinde). Boşsa sınır yok.
 */
export function chargeCutoff(customer: { openingDate: Date | null }, settings: Pick<AccountSettings, 'startDate'>): string | null {
  return customer.openingDate ? day(customer.openingDate) : settings.startDate;
}

export interface PostEntryInput {
  tenantId: string;
  userId: string | null;
  customerId: string;
  buildingId?: string | null;
  elevatorId?: string | null;
  workOrderId?: string | null;
  entryDate: string;
  dueDate?: string;
  kind: AccountEntryKind;
  direction: EntryDirection;
  net: string;
  vat?: string;
  withholding?: string;
  total: string;
  vatRate?: string | null;
  withholdingTenths?: number;
  description: string;
  refType?: string | null;
  refId?: string | null;
  invoiceStatus: InvoiceStatus;
  reason?: string;
  reversalOfId?: string | null;
}

/** Satırı yazar (numara CH-YYYY-NNNN). Çağıran cariyi kilitlemiş olmalı; eşleştirme ayrıca (autoAllocate). */
export async function postEntry(tx: Tx, i: PostEntryInput) {
  const number = await nextDocumentNumber(tx, i.tenantId, SEQ.entry[0], SEQ.entry[1]);
  return tx.accountEntry.create({
    data: {
      tenantId: i.tenantId,
      number,
      customerId: i.customerId,
      buildingId: i.buildingId ?? null,
      elevatorId: i.elevatorId ?? null,
      workOrderId: i.workOrderId ?? null,
      entryDate: toDay(i.entryDate),
      dueDate: toDay(i.dueDate ?? i.entryDate),
      kind: i.kind,
      direction: i.direction,
      netAmount: D(i.net),
      vatAmount: D(i.vat ?? '0'),
      withholdingAmount: D(i.withholding ?? '0'),
      totalAmount: D(i.total),
      vatRate: i.vatRate === null || i.vatRate === undefined ? null : D(i.vatRate),
      withholdingTenths: i.withholdingTenths ?? 0,
      description: i.description.slice(0, 500),
      refType: i.refType ?? null,
      refId: i.refId ?? null,
      invoiceStatus: i.invoiceStatus,
      reason: i.reason ?? '',
      reversalOfId: i.reversalOfId ?? null,
      createdById: i.userId,
    },
  });
}

export type OpenRow = { id: string; direction: EntryDirection; open: Dec; dueDate: Date; entryDate: Date };

/** Carinin açık (eşleşmemiş) satırları: borçlar en eski vadeden, alacaklar en eskiden. */
export async function openRows(tx: Tx, customerId: string): Promise<OpenRow[]> {
  const rows = await tx.$queryRaw<{ id: string; direction: EntryDirection; open: string; due_date: Date; entry_date: Date }[]>`
    SELECT e.id, e.direction, (e.total_amount - COALESCE(SUM(a.amount), 0))::text AS open, e.due_date, e.entry_date
    FROM account_entry e
    LEFT JOIN account_allocation a ON a.released_at IS NULL AND (a.debit_entry_id = e.id OR a.credit_entry_id = e.id)
    WHERE e.customer_id = ${customerId}::uuid
    GROUP BY e.id
    HAVING e.total_amount - COALESCE(SUM(a.amount), 0) > 0
    ORDER BY e.due_date, e.entry_date, e.created_at, e.id`;
  return rows.map((r) => ({ id: r.id, direction: r.direction, open: D(r.open), dueDate: r.due_date, entryDate: r.entry_date }));
}

/** Tek bir satırın açık tutarı. */
export async function openAmountOf(tx: Tx, entryId: string): Promise<Dec> {
  const r = await tx.$queryRaw<{ open: string }[]>`
    SELECT (e.total_amount - COALESCE((SELECT SUM(a.amount) FROM account_allocation a
             WHERE a.released_at IS NULL AND (a.debit_entry_id = e.id OR a.credit_entry_id = e.id)), 0))::text AS open
    FROM account_entry e WHERE e.id = ${entryId}::uuid`;
  return r[0] ? D(r[0].open) : ZERO;
}

export async function allocate(tx: Tx, tenantId: string, creditEntryId: string, debitEntryId: string, amount: Dec, manual = false) {
  if (amount.lte(0)) return;
  await tx.accountAllocation.create({ data: { id: uuidv7(), tenantId, creditEntryId, debitEntryId, amount, manual } });
}

/**
 * Eşleştirme: açık alacaklar (tahsilat, alacak, alacaklı açılış) en eski açık borçtan başlayarak kapatır.
 * Fazla ödeme carinin alacağı (avans) olarak açık kalır ve sonraki borç yazılınca burada kendiliğinden kapanır.
 */
export async function autoAllocate(tx: Tx, tenantId: string, customerId: string) {
  const rows = await openRows(tx, customerId);
  const debits = rows.filter((r) => r.direction === 'DEBIT');
  const credits = rows.filter((r) => r.direction === 'CREDIT');
  const data: { id: string; tenantId: string; creditEntryId: string; debitEntryId: string; amount: Dec }[] = [];
  let di = 0;
  for (const c of credits) {
    let left = c.open;
    while (left.gt(0) && di < debits.length) {
      const d = debits[di]!;
      const take = Prisma.Decimal.min(left, d.open);
      data.push({ id: uuidv7(), tenantId, creditEntryId: c.id, debitEntryId: d.id, amount: take });
      left = left.minus(take);
      d.open = d.open.minus(take);
      if (d.open.lte(0)) di++;
    }
    if (di >= debits.length) break;
  }
  if (data.length) await tx.accountAllocation.createMany({ data });
}

/** Satırın etkin eşleştirmelerini serbest bırakır (ters kayıtta borç geri açılır / alacak avansa döner). */
export async function releaseAllocations(tx: Tx, entryId: string) {
  await tx.accountAllocation.updateMany({ where: { releasedAt: null, OR: [{ creditEntryId: entryId }, { debitEntryId: entryId }] }, data: { releasedAt: new Date() } });
}

/**
 * Ters kayıt: aynı tutarda karşı yönlü REVERSAL satırı yazılır, asıl satırın eşleştirmeleri serbest bırakılır ve
 * ikisi birbirini kapatır. Aktarılmamış (Faturalanacak) satır "Fatura kesilmeyecek" olur; BAYT'a aktarılmış veya
 * faturalanmış satırda `baytCorrection` döner (ofise "BAYT'ta iade/düzeltme faturası gerekir" uyarısı).
 */
export async function reverseEntry(tx: Tx, ctx: { tenantId: string; userId: string | null; locale: string }, entryId: string, reason: string) {
  const e = await tx.accountEntry.findUnique({ where: { id: entryId } });
  if (!e) throw Errors.notFound();
  await lockCustomer(tx, e.customerId);
  const fresh = await tx.accountEntry.findUniqueOrThrow({ where: { id: entryId } });
  if (fresh.kind === 'REVERSAL') throw Errors.conflict('ENTRY_IS_REVERSAL');
  if (fresh.reversedById) throw Errors.conflict('ENTRY_ALREADY_REVERSED');
  await releaseAllocations(tx, e.id);
  const r = await postEntry(tx, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    customerId: e.customerId,
    buildingId: e.buildingId,
    elevatorId: e.elevatorId,
    workOrderId: e.workOrderId,
    entryDate: todayIso(),
    kind: 'REVERSAL',
    direction: e.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    net: e.netAmount.toFixed(2),
    vat: e.vatAmount.toFixed(2),
    withholding: e.withholdingAmount.toFixed(2),
    total: e.totalAmount.toFixed(2),
    vatRate: e.vatRate?.toFixed(2) ?? null,
    withholdingTenths: e.withholdingTenths,
    description: serverText(ctx.locale, 'd_reversal', { number: e.number, text: e.description }),
    refType: REF.reversal,
    refId: e.id,
    invoiceStatus: 'NOT_INVOICED',
    reason,
    reversalOfId: e.id,
  });
  const baytCorrection = fresh.invoiceStatus === 'EXPORTED' || fresh.invoiceStatus === 'INVOICED';
  await tx.accountEntry.update({
    where: { id: e.id },
    data: { reversedById: r.id, ...(fresh.invoiceStatus === 'TO_INVOICE' ? { invoiceStatus: 'NOT_INVOICED' as const } : {}) },
  });
  if (e.direction === 'DEBIT') await allocate(tx, ctx.tenantId, r.id, e.id, e.totalAmount);
  else await allocate(tx, ctx.tenantId, e.id, r.id, e.totalAmount);
  await autoAllocate(tx, ctx.tenantId, e.customerId);
  return { original: e, reversal: r, baytCorrection };
}

/** Bakiye (borç +, alacak −). */
export async function balanceOf(tx: Tx, customerId: string): Promise<Dec> {
  const r = await tx.$queryRaw<{ b: string | null }[]>`
    SELECT SUM(CASE WHEN direction = 'DEBIT' THEN total_amount ELSE -total_amount END)::text AS b
    FROM account_entry WHERE customer_id = ${customerId}::uuid`;
  return D(r[0]?.b ?? '0');
}

export async function balancesOf(tx: Tx, customerIds: string[]): Promise<Map<string, Dec>> {
  const map = new Map<string, Dec>();
  if (!customerIds.length) return map;
  const rows = await tx.$queryRaw<{ customer_id: string; b: string }[]>`
    SELECT customer_id, SUM(CASE WHEN direction = 'DEBIT' THEN total_amount ELSE -total_amount END)::text AS b
    FROM account_entry WHERE customer_id = ANY(${customerIds}::uuid[]) GROUP BY customer_id`;
  for (const r of rows) map.set(r.customer_id, D(r.b));
  return map;
}

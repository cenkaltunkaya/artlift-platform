import {
  istanbulDate,
  istanbulRangeBounds,
  reportRange,
  type DateRange,
  type Permission,
  type ReportPeriod,
} from '@artlift/shared';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { tr } from '../messaging/texts.js';
import { Prisma } from '../generated/prisma/client.js';

export type Dec = Prisma.Decimal;
export const D = (v: string | number | Prisma.Decimal | null | undefined) =>
  new Prisma.Decimal((v ?? 0).toString());
export const ZERO = new Prisma.Decimal(0);
export const money = (d: Prisma.Decimal | null | undefined) =>
  d === null || d === undefined ? null : d.toFixed(2);
export const dayText = (d: Date) => d.toISOString().slice(0, 10);
export const dayOrNull = (d: Date | null | undefined) => (d ? dayText(d) : null);
export const toDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

export const has = (auth: AuthContext, p: Permission) => auth.permissions.has(p);
/** Hepsi gerekir; yoksa 403. */
export function requireAll(auth: AuthContext, perms: readonly Permission[]) {
  for (const p of perms) if (!auth.permissions.has(p)) throw Errors.forbidden();
}

export interface ResolvedRange extends DateRange {
  /** Türkiye günü başı (dahil) ve bitişten sonraki ilk an (hariç) */
  start: Date;
  end: Date;
}
export function resolveRange(
  q: { period: ReportPeriod; from?: string; to?: string },
  today = istanbulDate(),
): ResolvedRange {
  const r = reportRange(q.period, today, q.from, q.to);
  return { ...r, ...istanbulRangeBounds(r) };
}
export function boundsOf(r: DateRange): ResolvedRange {
  return { ...r, ...istanbulRangeBounds(r) };
}

/** Sunucu tarafı çeviri (Excel başlıkları, PDF, e-posta): yoksa anahtarın son parçası. */
export function t(locale: string, key: string, params: Record<string, string | number> = {}): string {
  const raw = tr(locale, key) ?? tr('tr', key) ?? key.split('.').pop()!;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (params[k] === undefined ? '' : String(params[k])));
}
/** Sabit değer adı (ör. faults.status.OPEN); boşsa boş metin. */
export const label = (locale: string, prefix: string, value: string | null | undefined) =>
  value ? (tr(locale, `${prefix}.${value}`) ?? value) : '';

export const fullName = (u: { firstName: string; lastName: string } | null | undefined) =>
  u ? `${u.firstName} ${u.lastName}`.trim() : '';

/** Gelir (ciro) satırı türleri — Açılış Fişi, tahsilat ve elle alacak ciroya girmez. */
export const REVENUE_ENTRY_KINDS = [
  'MAINTENANCE',
  'REPAIR',
  'WORK_ORDER',
  'WORK_ORDER_PARTIAL',
  'MANUAL_DEBIT',
] as const;

/**
 * Ciro süzgeci (SQL): dönemde yazılan borç (KDV hariç = net), ters kayıtlar kendi tarihinde düşülür. `e` cari hareketi,
 * `o` ters kaydın asıl satırı (LEFT JOIN). Panel, ciro listesi, kârlılık ve haftalık özet aynı süzgeci kullanır.
 */
export const revenuePredicate = Prisma.sql`(
  (e.kind IN ('MAINTENANCE','REPAIR','WORK_ORDER','WORK_ORDER_PARTIAL','MANUAL_DEBIT') AND e.direction = 'DEBIT')
  OR (e.kind = 'REVERSAL' AND o.kind IN ('MAINTENANCE','REPAIR','WORK_ORDER','WORK_ORDER_PARTIAL','MANUAL_DEBIT') AND o.direction = 'DEBIT')
)`;
/** İşaretli net/brüt (ters kayıt eksi). */
export const signedNet = Prisma.sql`CASE WHEN e.kind = 'REVERSAL' THEN -e.net_amount ELSE e.net_amount END`;
export const signedGross = Prisma.sql`CASE WHEN e.kind = 'REVERSAL' THEN -(e.net_amount + e.vat_amount) ELSE (e.net_amount + e.vat_amount) END`;

/** Ciro türü (panel kırılımı): bakım, tamirat/parça, revizyon, montaj, elle borç. */
export function revenueKindOf(
  kind: string,
  workOrderType: string | null,
): 'MAINTENANCE' | 'REPAIR' | 'REVISION' | 'INSTALLATION' | 'MANUAL' {
  if (kind === 'MAINTENANCE') return 'MAINTENANCE';
  if (kind === 'REPAIR') return 'REPAIR';
  if (kind === 'MANUAL_DEBIT') return 'MANUAL';
  return workOrderType === 'INSTALLATION' ? 'INSTALLATION' : 'REVISION';
}

/**
 * Teklif raporlarında "gönderilen"e sayılmayan durumlar: yerine yenisi gelen (yeni revizyon sayılır) ve iptal edilen
 * (mükerrer/yanlış kayıt; müşterinin kararı değildir). Yönetim paneli ve Teklif dönüşümü raporu aynı kuralı kullanır.
 */
export const QUOTE_NOT_COUNTED = ['SUPERSEDED', 'CANCELLED'] as const;

import { formatDecimalInput } from '@artlift/shared';

/**
 * 24.12.2026 denetim (mobil-18) — müşteri teklif / acil parça onayı uygulamanın içinde. Uçlar ve kurallar web portalıyla
 * aynıdır (`/portal/quotes`, yetki `portal.quote`; iç maliyet bu yanıtlarda hiç yoktur). Burada yalnız gösterim mantığı.
 */
export type PortalQuoteItem = {
  id: string;
  displayNumber: string;
  type: string;
  status: string;
  title: string;
  building: { id: string; name: string } | null;
  customer: { id: string; name: string };
  validUntil: string | null;
  canDecide: boolean;
  currency?: string;
  totals?: { totalWithVat?: string };
};

export type PortalQuoteLine = { id: string; position: number; name: string; description: string | null; quantity: number | string; unit: string; unitPrice: string; amount: string; elevator: { code: string; name: string } | null };

export type PortalQuote = PortalQuoteItem & {
  note: string;
  terms: string;
  currency: string;
  decision: { decidedAt: string; note: string; source: 'PORTAL' | 'OFFICE'; byName?: string } | null;
  lines: PortalQuoteLine[];
  totals: { subtotal: string; generalDiscount: string; net: string; vat: string; totalWithVat: string };
};

/** Cevap bekleyenler önce (en yakın bitiş tarihi en üstte), sonra diğerleri geldiği sırayla. */
export function sortQuotes<T extends Pick<PortalQuoteItem, 'canDecide' | 'validUntil'>>(rows: T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.canDecide) - Number(a.r.canDecide) || (a.r.canDecide ? (a.r.validUntil ?? '9999').localeCompare(b.r.validUntil ?? '9999') : 0) || a.i - b.i)
    .map((x) => x.r);
}

export const awaitingCount = (rows: Pick<PortalQuoteItem, 'canDecide'>[] | undefined) => (rows ?? []).filter((r) => r.canDecide).length;

const SYMBOL: Record<string, string> = { TRY: '₺', USD: '$', EUR: '€' };

/** Tutar metni ("12.500,00 ₺"); tutar sunucudan metin gelir, kayan noktaya çevrilmez. */
export function quoteMoney(v: string | null | undefined, currency: string | null | undefined, locale: string): string {
  if (v === null || v === undefined || v === '') return '—';
  const neg = v.startsWith('-');
  const text = formatDecimalInput(neg ? v.slice(1) : v, locale, 2);
  return `${neg ? '−' : ''}${text} ${SYMBOL[currency ?? 'TRY'] ?? currency ?? '₺'}`;
}

export const isZero = (v: string | null | undefined) => !v || /^-?0*(\.0*)?$/.test(v);

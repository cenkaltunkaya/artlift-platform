import type { FieldUnprocessedAction, FieldUnprocessedStatus, FieldUnprocessedTarget } from '@artlift/shared';
import type { Page } from './types';

/** Aşama 14 (mimari M.4): sunucunun kabul etmediği saha kaydı (telefondan ham hâliyle gelir). */
export type UnprocessedPerson = { id: string; firstName: string; lastName: string };

export type UnprocessedRow = {
  id: string;
  userId: string;
  clientId: string;
  action: FieldUnprocessedAction;
  method: string;
  path: string;
  targetType: FieldUnprocessedTarget | null;
  targetId: string | null;
  fileCount: number;
  errorStatus: number;
  errorCode: string;
  occurredAt: string;
  receivedAt: string;
  status: FieldUnprocessedStatus;
  resolvedAt: string | null;
  resolutionNote: string | null;
  linkedType: FieldUnprocessedTarget | null;
  linkedId: string | null;
  user: UnprocessedPerson | null;
};

export type UnprocessedPage = Page<UnprocessedRow> & { openCount: number | null };

export type UnprocessedDetail = Omit<UnprocessedRow, 'fileCount' | 'user'> & {
  payload: unknown;
  user: UnprocessedPerson | null;
  resolvedBy: UnprocessedPerson | null;
  files: { id: string; name: string; mime: string; size: number }[];
  /** Hata metninin değişkenleri (ör. LOCATION_TOO_FAR: distance, radius); sunucuda hesaplanamazsa null. */
  errorParams?: Record<string, number> | null;
  /** Okunur özet: asansör ve kayıt numaraları (ham kimlik yerine). */
  related?: UnprocessedRelated;
};

export type UnprocessedRelated = {
  elevator: { id: string; code: string; name: string; building: string } | null;
  fault: { id: string; number: string } | null;
  maintenance: { id: string; number: string | null; period: string } | null;
  workOrder: { id: string; number: string } | null;
};

export const UNPROCESSED_TONE: Record<FieldUnprocessedStatus, 'warning' | 'success' | 'neutral'> = {
  OPEN: 'warning',
  LINKED: 'success',
  CLOSED: 'neutral',
};

/** Hedef kaydın web sayfası (devamlılık kaydı gibi ayrı sayfası olmayan türde null). */
export function targetHref(type: FieldUnprocessedTarget, id: string): string | null {
  switch (type) {
    case 'MAINTENANCE':
      return `/maintenance/${id}`;
    case 'FAULT':
      return `/faults/${id}`;
    case 'WORK_ORDER':
      return `/work-orders/${id}`;
    case 'INSPECTION':
      return `/inspections/${id}`;
    case 'PAYMENT':
      return `/account/payments/${id}`;
    case 'ASSET_ASSIGNMENT':
      return `/asset-assignments/${id}`;
    case 'EXPENSE':
      return '/staff/expenses';
    case 'ATTENDANCE':
      return null;
  }
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Yapıştırılan sayfa adresinden veya metinden kayıt kimliğini çıkarır (ör. https://…/faults/<id>). */
export const extractId = (s: string) => UUID_RE.exec(s)?.[0]?.toLowerCase() ?? null;

/** Ofis menüsündeki açık kayıt sayısı (rozet) ve liste için ortak sorgu anahtarı. */
export const unprocessedCountKey = ['field-unprocessed', 'open-count'] as const;

type T = { (key: string, values?: Record<string, string | number>): string; has: (key: string) => boolean };
/**
 * Değişkenli hata metinleri: değişkenler (sunucunun `errorParams`'ı) yoksa çevrilmemiş "{distance}" yazmasın diye
 * kısa metin kullanılır (kullanıcı denemesi, ofis-elif).
 */
const PARAM_ERRORS: Record<string, string[]> = { LOCATION_TOO_FAR: ['distance', 'radius'] };

/** Sunucunun reddetme sebebi: bilinen hata kodu çevrilir (değişkenleriyle), değilse HTTP kodu yazılır. */
export function errorReason(code: string, status: number, t: T, params?: Record<string, number> | null): string {
  const key = `errors.${code.toLowerCase()}`;
  const needs = PARAM_ERRORS[code];
  if (needs && !needs.every((k) => typeof params?.[k] === 'number')) {
    const short = `fieldUnprocessed.reasonShort.${code}`;
    if (t.has(short)) return t('fieldUnprocessed.reason', { reason: t(short) });
  }
  if (code && t.has(key)) return t('fieldUnprocessed.reason', { reason: t(key, params ?? undefined) });
  return t('fieldUnprocessed.errorStatus', { status });
}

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
};

export const UNPROCESSED_TONE: Record<FieldUnprocessedStatus, 'danger' | 'success' | 'neutral'> = {
  OPEN: 'danger',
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
/** Sunucunun reddetme sebebi: bilinen hata kodu çevrilir, değilse HTTP kodu yazılır. */
export function errorReason(code: string, status: number, t: T): string {
  const key = `errors.${code.toLowerCase()}`;
  if (code && t.has(key)) return t('fieldUnprocessed.reason', { reason: t(key) });
  return t('fieldUnprocessed.errorStatus', { status });
}

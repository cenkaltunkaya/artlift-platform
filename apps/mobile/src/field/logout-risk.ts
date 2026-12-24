import type { LocalDb, OutboxItem } from '../offline/types';

/**
 * 24.12.2026 denetim (mobil-05): çıkışta telefondan SİLİNECEK, sunucuya ulaşmamış emek. Çıkış her zaman onay sorar;
 * aşağıdakilerden biri varsa sayısıyla birlikte ayrıca uyarılır:
 * - `pending`: gönderilmeyi bekleyen kayıt
 * - `unreported`: sunucunun kabul etmediği ve ofise henüz İLETİLEMEMİŞ kayıt (kural reddi hariç: onda kaybolacak veri yok)
 * - `drafts`: yarıda bırakılmış form (bakım, arıza, tahsilat): işaretlenen madde, not, fotoğraf, imza, tutar
 */
export type LogoutRisk = { pending: number; unreported: number; drafts: number };

const filled = (v: unknown): boolean => {
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') return Object.keys(v).length > 0;
  return false;
};

/** Taslakta kullanıcının girdiği bir şey var mı (ekran açılınca yazılan boş taslak sayılmaz). */
export function draftHasWork(key: string, raw: string): boolean {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (!d || typeof d !== 'object') return false;
  if (key.startsWith('draft:payment:')) return filled(d.amount) || filled(d.payerName) || filled(d.chequeNo);
  const sig = d.signature as { strokes?: unknown[][] } | null | undefined;
  return (
    ['answers', 'faultyItems', 'parts', 'note', 'photos', 'signerName', 'signatureMissingReason', 'lines'].some((k) => filled(d[k])) ||
    !!d.runState ||
    !!d.cause ||
    !!sig?.strokes?.some((x) => Array.isArray(x) && x.length >= 2)
  );
}

export function outboxRisk(items: Pick<OutboxItem, 'status' | 'reported' | 'ruleRejected'>[]): Pick<LogoutRisk, 'pending' | 'unreported'> {
  let pending = 0;
  let unreported = 0;
  for (const o of items) {
    if (o.status === 'PENDING' || o.status === 'SENDING') pending++;
    else if (o.status === 'UNPROCESSED' && !o.reported && !o.ruleRejected) unreported++;
  }
  return { pending, unreported };
}

export async function logoutRisk(db: Pick<LocalDb, 'listMeta'>, outbox: { list(): Promise<OutboxItem[]> }): Promise<LogoutRisk> {
  const [metas, items] = await Promise.all([db.listMeta('draft:'), outbox.list()]);
  return { ...outboxRisk(items), drafts: metas.filter((m) => draftHasWork(m.key, m.value)).length };
}

export const hasLogoutRisk = (r: LogoutRisk) => r.pending + r.unreported + r.drafts > 0;

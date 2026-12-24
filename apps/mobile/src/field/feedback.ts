import type { OutboxItem } from '../offline/types';

/**
 * Sahadan gönderilen kaydın sonucu teknisyene açıkça söylenir (kullanıcı denemesi 18.12.2026: sunucu reddedince ekranda
 * hiçbir şey çıkmıyordu). Saf mantık: ekranlar ve testler kullanır. İş kuralı burada yok; sebep sunucunun hata kodundan.
 */

export type SubmitKind = 'SENT' | 'UNPROCESSED' | 'QUEUED';
export type SubmitResult = { kind: SubmitKind; item: OutboxItem | null };

/** Kuyruğun bu modülün kullandığı kısmı (testte sahte verilir). */
export type OutboxReader = { get(clientId: string): Promise<OutboxItem | null> };

const sleep = (ms: number) =>
  new Promise<'timeout'>((resolve) => {
    setTimeout(() => resolve('timeout'), Math.max(0, ms));
  });

/**
 * Kaydı hemen göndermeyi dener ve sonucunu bekler (en çok `timeoutMs`). Çekim yoksa veya süre dolarsa "telefonda
 * bekliyor" döner; gönderim kuyrukta sürer. Gönderim turu kayıt eklenmeden önce başlamışsa bir tur daha denenir.
 */
export async function awaitSubmit(outbox: OutboxReader, clientId: string, flush: () => Promise<unknown>, timeoutMs = 8_000, now: () => number = Date.now): Promise<SubmitResult> {
  const deadline = now() + timeoutMs;
  for (let round = 0; round < 2; round++) {
    const left = deadline - now();
    if (left <= 0) break;
    const r = await Promise.race([flush().then(() => 'done' as const, () => 'done' as const), sleep(left)]);
    const item = await outbox.get(clientId);
    if (!item) return { kind: 'QUEUED', item: null };
    if (item.status === 'SENT') return { kind: 'SENT', item };
    if (item.status === 'UNPROCESSED') return { kind: 'UNPROCESSED', item };
    // Denendi ama gitmedi (çekim yok / sunucu meşgul) ya da süre doldu: kuyrukta bekler.
    if (r === 'timeout' || item.attempts > 0) return { kind: 'QUEUED', item };
  }
  return { kind: 'QUEUED', item: await outbox.get(clientId) };
}

/** Ret sebebinin çeviri anahtarı (`errors.*`) ve parametreleri (ör. uzaklık/sınır). */
export function rejectionMessage(item: Pick<OutboxItem, 'lastErrorCode' | 'lastErrorMessageKey' | 'lastErrorMeta'>): { key: string; params: Record<string, string | number> } {
  const fromServer = item.lastErrorMessageKey && /^errors\.[a-z0-9_]+$/.test(item.lastErrorMessageKey) ? item.lastErrorMessageKey : null;
  const fromCode = item.lastErrorCode && /^[A-Z0-9_]+$/.test(item.lastErrorCode) ? `errors.${item.lastErrorCode.toLowerCase()}` : null;
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(item.lastErrorMeta ?? {})) if (typeof v === 'number' || typeof v === 'string') params[k] = v;
  return { key: fromServer ?? fromCode ?? 'errors.bad_request', params };
}

/**
 * Ar-Ge tur 6 kalanları: kural reddinde teknisyenin ne yapacağı (`mobile.field.ruleHint.<KOD>`; yoksa genel metin).
 * Parametreler sunucunun hata ayrıntısından (ör. diğer arızanın numarası, uzaklık).
 */
export function ruleHintMessage(item: Pick<OutboxItem, 'lastErrorCode' | 'lastErrorMeta'>): { key: string; fallback: string; params: Record<string, string | number> } {
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(item.lastErrorMeta ?? {})) if (typeof v === 'number' || typeof v === 'string') params[k] = v;
  const code = item.lastErrorCode && /^[A-Z0-9_]+$/.test(item.lastErrorCode) ? item.lastErrorCode : 'default';
  return { key: `mobile.field.ruleHint.${code}`, fallback: 'mobile.field.ruleHint.default', params };
}

/**
 * Bu kayda (bakım/arıza/iş emri) ait, hâlâ geçerli son ret: aynı işlem (aynı uç) sonradan yeniden gönderildiyse eski ret
 * gösterilmez. Teknisyen kaydı Gönderimler ekranından kaldırınca da kaybolur.
 */
export function latestRejection(items: OutboxItem[] | undefined, refId: string, actions?: OutboxItem['action'][]): OutboxItem | null {
  const last = new Map<string, OutboxItem>();
  for (const o of [...(items ?? [])].sort((a, b) => a.seq - b.seq)) {
    if (o.refId !== refId || (actions && !actions.includes(o.action))) continue;
    last.set(`${o.action} ${o.path}`, o);
  }
  let found: OutboxItem | null = null;
  for (const o of last.values()) if (o.status === 'UNPROCESSED' && (!found || o.seq > found.seq)) found = o;
  return found;
}

/**
 * 24.12.2026 — "Yeniden gönder" gereksiz mi: aynı işlem (aynı uç, aynı kayıt) bu kayıttan SONRA yeniden kuyruğa girmiş ve
 * reddedilmemişse (bekliyor ya da gitti) eski kaydı tekrar göndermenin anlamı yoktur; düğme gösterilmez.
 */
export function supersededByLater(items: OutboxItem[] | undefined, item: OutboxItem): boolean {
  if (!item.refId) return false;
  return (items ?? []).some((o) => o.seq > item.seq && o.refId === item.refId && o.action === item.action && o.path === item.path && o.status !== 'UNPROCESSED');
}

/**
 * 24.12.2026 — bekleyen kaydın neden gitmediği, teknik kod yerine okunur metinle ("Son hata: NETWORK" yazmaz).
 * `mobile.field.outbox.waiting.<TÜR>`; hiç denenmemiş ve çekim varken bekleyen kayıtta metin yoktur.
 */
export type WaitingReason = 'NETWORK' | 'SERVER' | 'BUSY' | 'SESSION' | 'UPDATE';
export function waitingReason(item: Pick<OutboxItem, 'status' | 'attempts' | 'lastErrorStatus' | 'lastErrorCode'>, online: boolean): WaitingReason | null {
  if (item.status !== 'PENDING' && item.status !== 'SENDING') return null;
  if (!online) return 'NETWORK';
  if (item.attempts === 0) return null;
  const s = item.lastErrorStatus ?? 0;
  if (!s) return 'NETWORK';
  if (s === 401) return 'SESSION';
  if (s === 426) return 'UPDATE';
  if (s === 429) return 'BUSY';
  return 'SERVER';
}

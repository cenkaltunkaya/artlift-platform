import type { OutboxItem } from '../offline/types';

/**
 * "Günü başlat / Günü bitir" durumunun saf hesabı (web `AttendanceCard` ile aynı): kuyrukta bekleyen son kayıt
 * sunucudaki durumu geçersiz kılar (çekimsiz "Günü başlat" denmişse düğme "Günü bitir" olur). Sunucu kuralı aynen işler;
 * kayıt `/attendance/events` ucuna `clientId` ile gider, tekrar gönderimde ikinci kez yazılmaz.
 */
export const ATTENDANCE_PATH = '/attendance/events';

export type AttendanceKind = 'CHECK_IN' | 'CHECK_OUT';
export type AttendanceEvent = { kind: AttendanceKind; at: string; locationMissing?: boolean };
export type AttendanceToday = { date: string; checkedIn: boolean; events: AttendanceEvent[] };

export type AttendanceView = {
  checkedIn: boolean;
  dayDone: boolean;
  /** İlk giriş anı (sunucudan; yoksa kuyruktaki ilk giriş). */
  firstIn: string | null;
  lastOut: string | null;
  /** Gönderilmeyi bekleyen mesai kaydı sayısı. */
  waiting: number;
  next: AttendanceKind;
};

const isAttendance = (o: OutboxItem) => o.action === 'ATTENDANCE' && o.path === ATTENDANCE_PATH;
const kindOf = (o: OutboxItem): AttendanceKind | null => {
  const k = (o.body as { kind?: unknown } | null)?.kind;
  return k === 'CHECK_IN' || k === 'CHECK_OUT' ? k : null;
};
const atOf = (o: OutboxItem) => (o.body as { at?: string } | null)?.at ?? o.createdAt;

/**
 * `today.fetchedAt`: sunucu durumunun telefona indiği an. Ondan SONRA gönderilmiş kayıtlar da (sunucu durumu henüz
 * yenilenmediyse) geçerli sayılır; düğme yanlışlıkla eski hâline dönmez.
 */
export function attendanceView(today: (AttendanceToday & { fetchedAt?: string }) | null | undefined, outbox: OutboxItem[] | undefined, todayIso: string): AttendanceView {
  const fetchedAt = today?.fetchedAt ? Date.parse(today.fetchedAt) : 0;
  const pending = (o: OutboxItem) => o.status === 'PENDING' || o.status === 'SENDING';
  const queued = (outbox ?? [])
    .filter((o) => isAttendance(o) && (pending(o) || (o.status === 'SENT' && !!o.sentAt && Date.parse(o.sentAt) > fetchedAt)))
    .sort((a, b) => a.seq - b.seq);
  // Sunucudaki gün bugünün günü değilse (eski önbellek) yalnız açık kalan giriş geçerlidir.
  const fresh = today && today.date === todayIso ? today : null;
  const events = fresh?.events ?? [];
  const last = queued.at(-1);
  const lastKind = last ? kindOf(last) : null;
  const checkedIn = lastKind ? lastKind === 'CHECK_IN' : Boolean(today?.checkedIn);
  const firstIn = events.find((e) => e.kind === 'CHECK_IN')?.at ?? (queued.find((o) => kindOf(o) === 'CHECK_IN') ? atOf(queued.find((o) => kindOf(o) === 'CHECK_IN')!) : null);
  const outs = [...events.filter((e) => e.kind === 'CHECK_OUT').map((e) => e.at), ...queued.filter((o) => kindOf(o) === 'CHECK_OUT').map(atOf)];
  const lastOut = outs.at(-1) ?? null;
  return { checkedIn, dayDone: !checkedIn && !!firstIn && !!lastOut, firstIn, lastOut, waiting: queued.filter(pending).length, next: checkedIn ? 'CHECK_OUT' : 'CHECK_IN' };
}

/** Kuyrukta bekleyen mesai kaydına gönderim anındaki telefon saati eklenir (sunucu saat farkını buna göre ölçer; web ile aynı). */
export function withSentAt(path: string, body: unknown, now: Date): unknown {
  if (path !== ATTENDANCE_PATH || !body || typeof body !== 'object') return body;
  return { ...(body as Record<string, unknown>), sentAt: now.toISOString() };
}

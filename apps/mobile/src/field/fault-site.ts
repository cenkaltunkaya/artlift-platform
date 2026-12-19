import { OPEN_PART_REQUEST_STATUSES, PENDING_PART_REQUEST_STATUSES, formatPhone } from '@artlift/shared';
import type { OutboxItem } from '../offline/types';
import type { FieldPackage, SyncBuilding, SyncFault } from './types';

/**
 * Telefon arıza ekranının saf mantığı (tur 6): kimi arayacağı, başka arızada sahada mı, parça talebi durumu, kapatıldı mı.
 * İş kuralı sunucudadır; burada yalnız telefondaki paket + gönderim kuyruğundan "şu an ne görünmeli" hesaplanır.
 */

/** Kuyruktaki, paketin henüz bilmediği işlemler: bekleyen/gönderiliyor her zaman; gönderilmiş olan paket üretildikten sonra gittiyse. */
export function effectiveOps(items: OutboxItem[] | undefined, generatedAt: string | null | undefined): OutboxItem[] {
  const pkgAt = generatedAt ? new Date(generatedAt).getTime() : 0;
  return (items ?? [])
    .filter((o) => o.status === 'PENDING' || o.status === 'SENDING' || (o.status === 'SENT' && !!o.sentAt && new Date(o.sentAt).getTime() > pkgAt))
    .sort((a, b) => a.seq - b.seq);
}

export type FaultContact = { role: 'REPORTER' | 'MANAGER'; name: string; phone: string | null; phoneText: string | null };

/**
 * Arıza kartındaki kişi (web: "Bildirim: … ad + telefon"). Bildiren varsa o; bildirenin telefonu yoksa aranacak kişi
 * bina yöneticisi olur. Bildiren hiç yoksa (usta sahada açtıysa) bina yöneticisi.
 */
export function faultContacts(f: Pick<SyncFault, 'reporterName' | 'reporterPhone'>, b: Pick<SyncBuilding, 'managerName' | 'managerPhone'> | undefined): FaultContact[] {
  const out: FaultContact[] = [];
  const name = (f.reporterName ?? '').trim();
  const phone = f.reporterPhone || null;
  if (name || phone) out.push({ role: 'REPORTER', name, phone, phoneText: phone ? formatPhone(phone) : null });
  if (!phone && b?.managerPhone) out.push({ role: 'MANAGER', name: (b.managerName ?? '').trim(), phone: b.managerPhone, phoneText: formatPhone(b.managerPhone) });
  return out;
}

const isOpen = (s: string) => (OPEN_PART_REQUEST_STATUSES as readonly string[]).includes(s);
const isPendingApproval = (s: string) => (PENDING_PART_REQUEST_STATUSES as readonly string[]).includes(s);

/** Bu arızada kuyrukta bekleyen (veya paket bilmeden gönderilmiş) parça talepleri. */
export const queuedPartRequests = (ops: OutboxItem[], faultId: string) => ops.filter((o) => o.refId === faultId && o.action === 'FAULT_PART_REQUEST');

/** Telefonda geri çekilmiş (kuyrukta) talep kimlikleri. */
export function withdrawnIds(ops: OutboxItem[]): Set<string> {
  const ids = new Set<string>();
  for (const o of ops) {
    const m = /^\/fault-part-requests\/([^/]+)\/withdraw$/.exec(o.path);
    if (m) ids.add(m[1]!);
  }
  return ids;
}

/**
 * "Sonra döneceğim" basılabilir mi: sunucu açık parça talebi (fiyat bekliyor / müşteride / onaylandı) ister.
 * Paket eski sunucudansa (talep listesi yok) "parça onayı bekliyor" rozetine bakılır. Kuyrukta bekleyen talep de sayılır
 * (kuyruk sırayla gider: talep önce, ayrılış sonra).
 */
export function hasOpenPartRequest(f: Pick<SyncFault, 'id' | 'awaitingParts' | 'partRequests'>, ops: OutboxItem[]): boolean {
  const gone = withdrawnIds(ops);
  const server = f.partRequests ? f.partRequests.some((r) => isOpen(r.status) && !gone.has(r.id)) : f.awaitingParts;
  return server || queuedPartRequests(ops, f.id).length > 0;
}

/** Onay bekleyen (fiyat / müşteri) talep var mı: kapatmada "parçasız kapat" onayı gerekir. */
export function hasPendingApproval(f: Pick<SyncFault, 'id' | 'awaitingParts' | 'partRequests'>, ops: OutboxItem[]): boolean {
  const gone = withdrawnIds(ops);
  const server = f.partRequests ? f.partRequests.some((r) => isPendingApproval(r.status) && !gone.has(r.id)) : f.awaitingParts;
  return server || queuedPartRequests(ops, f.id).length > 0;
}

/** Müşteri reddetti ve onaylı talep yok: kapatırken not zorunlu (sunucu da denetler). */
export function partsRejected(f: Pick<SyncFault, 'partRequests'>): boolean {
  const r = f.partRequests ?? [];
  return r.some((x) => x.status === 'REJECTED') && !r.some((x) => x.status === 'APPROVED' || x.status === 'INSTALLED');
}

/** Telefondaki son duruma göre bu arızada sahada mı (varış / ayrılış / kapatma işlemleri kuyruk sırasıyla uygulanır). */
export function onSiteNow(f: Pick<SyncFault, 'id' | 'status'>, ops: OutboxItem[]): boolean {
  let on = f.status === 'IN_PROGRESS';
  for (const o of ops) {
    if (o.refId !== f.id) continue;
    if (o.action === 'FAULT_ARRIVE') on = true;
    else if (o.action === 'FAULT_COMPLETE' || o.path.endsWith('/leave-site') || o.path.endsWith('/undo-arrive')) on = false;
  }
  return on;
}

export type SiteConflict = { id: string; number: string; canLeave: boolean };

/**
 * Hata 1 (Ar-Ge 19.12): teknisyen başka arızada sahadayken yeni arızaya varamaz. Telefondaki paket bunu bildiğinden
 * "Yola çıktım" / "Sahaya vardım"dan önce söylenir. `canLeave`: o arızada açık parça talebi var, "Sonra döneceğim" basılabilir;
 * yoksa önce o arıza kapatılmalı.
 */
export function onSiteElsewhere(pkg: Pick<FieldPackage, 'faults' | 'generatedAt'>, items: OutboxItem[] | undefined, currentId: string): SiteConflict | null {
  const ops = effectiveOps(items, pkg.generatedAt);
  for (const f of pkg.faults) {
    if (f.id === currentId || !onSiteNow(f, ops)) continue;
    return { id: f.id, number: f.number, canLeave: hasOpenPartRequest(f, ops) };
  }
  return null;
}

export type ClosedState = { number: string; sent: boolean };

/**
 * Paket artık arızayı içermiyor ama telefondan kapatıldıysa (bildirimden gelindi): "AR-… kapatıldı" gösterilir.
 * İşlenemeyen kapatma sayılmaz (ret bandı görünür). Numara kuyruk kaydının adıdır (`completeFault` etiketi).
 */
export function closedLocally(items: OutboxItem[] | undefined, faultId: string): ClosedState | null {
  const op = [...(items ?? [])].reverse().find((o) => o.refId === faultId && o.action === 'FAULT_COMPLETE' && o.status !== 'UNPROCESSED');
  if (!op) return null;
  return { number: op.label.split(' · ')[0] ?? op.label, sent: op.status === 'SENT' };
}

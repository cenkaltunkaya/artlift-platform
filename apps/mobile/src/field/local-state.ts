import type { OutboxItem } from '../offline/types';
import type { FieldPackage, SyncFault, SyncMaintenance } from './types';

/**
 * "Bugün" listesinin telefondaki hâli: paket sunucudan gelene kadar teknisyenin kendi gönderdiği (veya kuyrukta bekleyen)
 * işlemler listeye hemen yansır (kullanıcı denemesi 18.12.2026: bakım/arıza bitince liste eski kalıyordu).
 * - Kuyrukta bekleyen / gönderiliyor: her zaman uygulanır.
 * - Gönderildi: yalnız paket gönderimden ÖNCE üretildiyse (paket henüz bu işlemi bilmiyor) uygulanır.
 * - İşlenemedi: uygulanmaz (sunucu kabul etmedi).
 * İş kuralı yok: yalnız "bu kayıt için şu işlem yapıldı" bilgisi gösterilir; asıl durum paket yenilenince sunucudan gelir.
 */
export type LocalMaintenance = SyncMaintenance & { localPending: boolean };
export type LocalFault = SyncFault & { closing: boolean; localPending: boolean };

const isPending = (o: OutboxItem) => o.status === 'PENDING' || o.status === 'SENDING';

export function effective(items: OutboxItem[], generatedAt: string | null): OutboxItem[] {
  const pkgAt = generatedAt ? new Date(generatedAt).getTime() : 0;
  return items.filter((o) => isPending(o) || (o.status === 'SENT' && !!o.sentAt && new Date(o.sentAt).getTime() > pkgAt));
}

export function withLocalProgress(pkg: FieldPackage, items: OutboxItem[] | undefined): { maintenances: LocalMaintenance[]; faults: LocalFault[] } {
  const eff = effective(items ?? [], pkg.generatedAt);
  const by = (refId: string) => eff.filter((o) => o.refId === refId);

  const maintenances = pkg.maintenances.map((m): LocalMaintenance => {
    const mine = by(m.id);
    const localPending = mine.some(isPending);
    if (m.status !== 'COMPLETED' && mine.some((o) => o.action === 'MAINTENANCE_COMPLETE')) return { ...m, status: 'COMPLETED', localPending };
    if (m.status === 'PLANNED' && mine.some((o) => o.action === 'MAINTENANCE_START')) return { ...m, status: 'IN_PROGRESS', localPending };
    return { ...m, localPending };
  });

  const faults: LocalFault[] = [];
  for (const f of pkg.faults) {
    const mine = by(f.id);
    const close = mine.find((o) => o.action === 'FAULT_COMPLETE');
    // Kapatma sunucuya ulaştı: arıza artık "üstümdeki arızalar"da değil.
    if (close && close.status === 'SENT') continue;
    let next: LocalFault = { ...f, closing: !!close, localPending: mine.some(isPending) };
    if (!next.departedAt && mine.some((o) => o.path.endsWith('/depart'))) next = { ...next, departedAt: mine.find((o) => o.path.endsWith('/depart'))!.createdAt };
    // "Gördüm" kuyrukta bekliyorsa (veya yola çıkıldıysa) görülmüş sayılır.
    const seenOp = mine.find((o) => o.path.endsWith('/seen'));
    if (!next.seenAt && (seenOp || next.departedAt)) next = { ...next, seenAt: seenOp?.createdAt ?? next.departedAt };
    const arriveOp = mine.find((o) => o.action === 'FAULT_ARRIVE');
    if ((next.status === 'ASSIGNED' || next.status === 'OPEN') && arriveOp) next = { ...next, status: 'IN_PROGRESS' };
    // Ar-Ge tur 8: kuyruktaki varış anı hedef süre rozetinde "vardı" sayılır (sayaç akmaya devam etmez).
    if (!next.arrivedAt && arriveOp) next = { ...next, arrivedAt: (arriveOp.body as { at?: string } | null)?.at ?? arriveOp.createdAt };
    faults.push(next);
  }
  return { maintenances, faults };
}

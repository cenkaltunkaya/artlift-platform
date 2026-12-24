import type { OutboxItem } from '../offline/types';
import type { SyncBuilding, SyncElevator } from './types';

/**
 * Teknisyenin kısa arıza formu (saha taraması 19.12, hata 2 ve 4/9). Uç ve gövde web `/faults/new` ile aynıdır
 * (`POST /faults`, `createFaultSchema`); atama yetkisi olmayan teknisyeni sunucu zaten kendisine atar.
 */
export type NewFaultForm = { elevatorId: string; description: string; trapped: boolean; working: boolean; selfAssign: boolean };

/** Asansör listesi: önce kendi asansörlerim (bakım/arıza teknisyeni), sonra diğerleri; arşivlenenler yok. */
export function pickElevators(elevators: SyncElevator[], building: (id: string) => SyncBuilding | undefined, q: string, limit = 30): SyncElevator[] {
  const words = q.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
  const text = (e: SyncElevator) => `${e.code} ${e.name} ${building(e.buildingId)?.name ?? ''} ${building(e.buildingId)?.address ?? ''}`.toLocaleLowerCase('tr');
  const mine = (e: SyncElevator) => (e.maintenanceTechnicianIsMe || e.faultTechnicianIsMe ? 0 : 1);
  return elevators
    .filter((e) => !e.archived && words.every((w) => text(e).includes(w)))
    .sort((a, b) => mine(a) - mine(b) || a.code.localeCompare(b.code))
    .slice(0, limit);
}

/**
 * Sunucuya gidecek gövde. Mahsur varsa asansör çalışmıyor sayılır. "Ben bakıyorum": atama yetkisi olan kişide
 * kendi kimliğiyle atanır; yetkisi olmayan teknisyende alan gönderilmez (sunucu kendine atar).
 */
export function faultBody(f: NewFaultForm, a: { canAssign: boolean; myUserId: string }) {
  return {
    elevatorId: f.elevatorId,
    description: f.description.trim(),
    trapped: f.trapped,
    urgent: false,
    notWorking: f.trapped ? true : !f.working,
    ...(a.canAssign && f.selfAssign ? { assigneeId: a.myUserId } : {}),
  };
}

export const faultFormReady = (f: NewFaultForm) => !!f.elevatorId && f.description.trim().length >= 3;

// ---------------------------------------------------------------- Çekimsiz arıza açma (24.12.2026, docs/01 B.4)

/** Arıza açma ucu (web `/faults/new` ile aynı). */
export const NEW_FAULT_PATH = '/faults';

/**
 * Sunucuya giden gövdeye tekil kimlik ve işlemin telefonda yapıldığı an eklenir. Aynı `clientId` ile ikinci kez gelen
 * istekte sunucu yeni arıza açmaz, ilk açılanı döner; bu yüzden kimlik form açıkken bir kez üretilir ve hem doğrudan
 * gönderimde hem kuyrukta AYNI kalır.
 */
export const queuedFaultBody = <B extends object>(body: B, clientId: string, occurredAt: string) => ({ ...body, clientId, occurredAt });

/**
 * Güvenlik: çekim yokken mahsur / acil arıza kuyruğa girdiğinde ofis ve nöbetçi HABERSİZDİR. Ekran bunu belirgin uyarı
 * ve "Ofisi ara" düğmesiyle söyler.
 */
export const notReachedOfficeWarning = (f: { trapped?: boolean; urgent?: boolean }, online: boolean) => !online && (!!f.trapped || !!f.urgent);

/** "Ofisi ara": şu an aranacak numara (mesai dışında nöbet hattı), yoksa firma telefonu. Çekimsizde son bilinen değer. */
export const officePhoneOf = (tenant: { callPhone?: string | null; phone?: string | null } | null | undefined): string | null =>
  tenant?.callPhone || tenant?.phone || null;

export const isNewFaultOp = (o: Pick<OutboxItem, 'method' | 'path'>) => o.method === 'POST' && o.path === NEW_FAULT_PATH;

/**
 * Telefonda açılıp henüz paketle gelmemiş arıza satırı ("Bugün" > Üstümdeki arızalar):
 * - WAITING: kuyrukta, numarası yok ("Gönderilmeyi bekliyor · numara internet gelince verilecek")
 * - REJECTED: sunucu kabul etmedi (ayrıntı "Bekleyen işlemler"de; teknisyen listeden kaldırana kadar görünür)
 * - SENT: gitti ve numarası belli, ama telefondaki paket henüz yenilenmedi
 * Gerçek arıza pakete geldiği anda geçici satır kalkar: aynı arıza iki kez görünmez.
 */
export type LocalNewFault = {
  clientId: string;
  elevatorId: string;
  description: string;
  trapped: boolean;
  urgent: boolean;
  createdAt: string;
  state: 'WAITING' | 'REJECTED' | 'SENT';
  faultId: string | null;
  number: string | null;
};

export function localNewFaults(items: OutboxItem[] | undefined, pkg: { faults: { id: string }[]; generatedAt: string | null } | null): LocalNewFault[] {
  const known = new Set((pkg?.faults ?? []).map((f) => f.id));
  const pkgAt = pkg?.generatedAt ? new Date(pkg.generatedAt).getTime() : 0;
  const out: LocalNewFault[] = [];
  for (const o of items ?? []) {
    if (!isNewFaultOp(o)) continue;
    const b = (o.body ?? {}) as { elevatorId?: string; description?: string; trapped?: boolean; urgent?: boolean; occurredAt?: string };
    const row = (state: LocalNewFault['state']): LocalNewFault => ({
      clientId: o.clientId,
      elevatorId: b.elevatorId ?? '',
      description: b.description ?? '',
      trapped: !!b.trapped,
      urgent: !!b.urgent,
      createdAt: b.occurredAt ?? o.createdAt,
      state,
      faultId: o.result?.id ?? null,
      number: o.result?.number ?? null,
    });
    if (o.status === 'PENDING' || o.status === 'SENDING') out.push(row('WAITING'));
    else if (o.status === 'UNPROCESSED') out.push(row('REJECTED'));
    else if (o.status === 'SENT' && o.result?.id && o.sentAt) {
      // Paket gönderimden SONRA üretildiyse sunucunun bildiği doğrudur: arıza ya listede ya da başkasına/havuza gitti.
      if (!known.has(o.result.id) && new Date(o.sentAt).getTime() > pkgAt) out.push(row('SENT'));
    }
  }
  return out;
}

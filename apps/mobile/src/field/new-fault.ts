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

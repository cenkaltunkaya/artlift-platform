import type { ApiClient } from '../api/client';
import type { LocalDb } from '../offline/types';

/**
 * urun-19 — asansöre takılmış, garantisi süren parçalar (`GET /elevators/:id/part-warranties`; web saha formuyla aynı veri,
 * fiyat/maliyet yok). Son yanıt telefonda saklanır: makine dairesinde çekim olmasa da uyarı görünür. Süresi dolan elenir.
 */
export type PartWarranty = { materialId: string; code: string; name: string; usedOn: string; warrantyUntil: string };

const key = (elevatorId: string) => `partWarranties:${elevatorId}`;

export const activeWarranties = (items: PartWarranty[], today: string) => new Map(items.filter((w) => w.warrantyUntil >= today).map((w) => [w.materialId, w]));

export async function loadPartWarranties(api: Pick<ApiClient, 'get'>, db: Pick<LocalDb, 'getMeta' | 'setMeta'>, elevatorId: string): Promise<PartWarranty[]> {
  try {
    const { items } = await api.get<{ items: PartWarranty[] }>(`/elevators/${elevatorId}/part-warranties`);
    await db.setMeta(key(elevatorId), items.length ? JSON.stringify(items) : null);
    return items;
  } catch {
    // Çekim yok ya da yetki yok: son bilinen liste; o da yoksa uyarı sessizce atlanır (form engellenmez).
    try {
      return JSON.parse((await db.getMeta(key(elevatorId))) ?? '[]') as PartWarranty[];
    } catch {
      return [];
    }
  }
}

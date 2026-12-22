import { z } from 'zod';

/**
 * Ar-Ge tur 10: ofisin dağıtım panosu (ilk adım, salt okunur). Açık arızalar, seçilen günün bakımları ve teknisyenler
 * tek ekranda; atama arıza ayrıntısındaki mevcut akışla yapılır (sürükle-bırak yok). Kurallar docs/01 "Ar-Ge tur 10
 * (dağıtım panosu)".
 */

const boardDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'errors.invalid_date');

/** `date` boşsa bugün (Türkiye saati). */
export const dispatchBoardSchema = z.object({ date: boardDate.optional() });
export type DispatchBoardQuery = z.output<typeof dispatchBoardSchema>;

/** Arızanın panodaki aşaması: havuzda / atandı / yolda / sahada. */
export const DISPATCH_FAULT_STAGES = ['POOL', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE'] as const;
export type DispatchFaultStage = (typeof DISPATCH_FAULT_STAGES)[number];

/** Öncelik: mahsur kalma > acil > normal (arıza listesi ve hedef süreyle aynı sıra). */
export const DISPATCH_PRIORITIES = ['TRAPPED', 'URGENT', 'NORMAL'] as const;
export type DispatchPriority = (typeof DISPATCH_PRIORITIES)[number];

/** Bakımın o günkü durumu: planlı / başladı / gecikti / yapıldı. */
export const DISPATCH_MAINTENANCE_STATES = ['PLANNED', 'IN_PROGRESS', 'OVERDUE', 'DONE'] as const;
export type DispatchMaintenanceState = (typeof DISPATCH_MAINTENANCE_STATES)[number];

/**
 * Teknisyenin "son bilinen konumu"nun kaynağı. Yeni konum takibi yoktur: yalnız kişinin kendi bastığı iş anlarında
 * telefonun verdiği konum (sahaya varış, bakımı başlatma, Günü başlat / bitir) okunur; o gün hiçbiri yoksa en son
 * çalıştığı binanın kayıtlı konumu (`LAST_BUILDING`) gösterilir.
 */
export const DISPATCH_LOCATION_SOURCES = ['FAULT_ARRIVAL', 'MAINTENANCE_START', 'CHECK_IN', 'CHECK_OUT', 'LAST_BUILDING'] as const;
export type DispatchLocationSource = (typeof DISPATCH_LOCATION_SOURCES)[number];

/** "En son çalıştığı bina" geriye en çok bu kadar gün bakılır (daha eskisi yanıltıcı olur, gösterilmez). */
export const DISPATCH_LAST_BUILDING_DAYS = 30;

type StageInput = { status: string; departedAt?: string | Date | null };

/**
 * Arıza durumundan pano aşaması. `ASSIGNED` + "Yola çıktım" basılmış → yolda. "Sonra döneceğim" ile sahadan ayrılan
 * arıza `ASSIGNED`'a döndüğü için yeniden "atandı" görünür. Kapalı arızada `null`.
 */
export function dispatchFaultStage(f: StageInput): DispatchFaultStage | null {
  if (f.status === 'OPEN') return 'POOL';
  if (f.status === 'IN_PROGRESS') return 'ON_SITE';
  if (f.status === 'ASSIGNED') return f.departedAt ? 'EN_ROUTE' : 'ASSIGNED';
  return null;
}

export const dispatchPriority = (f: { trapped: boolean; urgent?: boolean | null }): DispatchPriority => (f.trapped ? 'TRAPPED' : f.urgent ? 'URGENT' : 'NORMAL');

type SortInput = { trapped: boolean; urgent?: boolean | null; status: string; createdAt: string | Date; id: string };
const time = (v: string | Date) => (typeof v === 'string' ? Date.parse(v) : v.getTime());

/**
 * Panodaki arıza sırası: mahsur en üstte, sonra acil, sonra normal; aynı öncelikte havuzdaki (kimseye verilmemiş)
 * arıza önce, sonra en eski açılan. Yeni dizi döner.
 */
export function sortDispatchFaults<T extends SortInput>(rows: readonly T[]): T[] {
  const rank = (f: SortInput) => DISPATCH_PRIORITIES.indexOf(dispatchPriority(f));
  return [...rows].sort((a, b) => rank(a) - rank(b) || Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || time(a.createdAt) - time(b.createdAt) || a.id.localeCompare(b.id));
}

/** Türkiye günü [başı, sonu) (sabit UTC+3; Türkiye yaz saati uygulamaz). */
export function istanbulDayBounds(date: string): { start: Date; end: Date } {
  const start = new Date(`${date}T00:00:00+03:00`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** Ad soyadın baş harfleri (haritadaki teknisyen dairesi): "Ali Veli Kaya" → "AK". */
export function nameInitials(firstName: string, lastName: string): string {
  const first = firstName.trim().charAt(0);
  const last = lastName.trim().split(/\s+/).at(-1)?.charAt(0) ?? '';
  return `${first}${last}`.toLocaleUpperCase('tr-TR');
}

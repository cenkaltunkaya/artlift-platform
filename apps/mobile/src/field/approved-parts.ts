import type { StockUnit } from '@artlift/shared';

/** Taslağın bu işlevin kullandığı alanları (drafts.ts `Draft` ile uyumlu; saf modül, birim testi için). */
type DraftLike = { parts: { materialId?: string | null; name: string; quantity: number; unit?: StockUnit | null }[]; approvedPrefill?: string[] };

/**
 * Onaylanan parçaları "Kullanılan parçalar"a ekler (web saha ekranıyla aynı kural): her onay (talep/teklif) bir kez;
 * teknisyen çıkardıysa geri gelmez. Değişiklik yoksa aynı taslak döner.
 */
export function withApprovedParts<D extends DraftLike>(d: D, approved: { materialId: string | null; name: string; quantity: number; unit: StockUnit | null; partRequestId: string }[] | undefined): D {
  const done = new Set(d.approvedPrefill ?? []);
  const fresh = (approved ?? []).filter((p) => !done.has(p.partRequestId));
  if (!fresh.length) return d;
  return {
    ...d,
    parts: [...d.parts, ...fresh.map((p) => ({ materialId: p.materialId, name: p.name, quantity: p.quantity, unit: p.unit }))],
    approvedPrefill: [...done, ...new Set(fresh.map((p) => p.partRequestId))],
  };
}


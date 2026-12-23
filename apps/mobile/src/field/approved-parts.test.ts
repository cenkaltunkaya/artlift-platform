import { describe, expect, it } from 'vitest';
import { withApprovedParts } from './approved-parts';

const emptyDraft = () => ({ parts: [] as { materialId?: string | null; name: string; quantity: number; unit?: 'PIECE' | null }[], approvedPrefill: undefined as string[] | undefined });

const part = (partRequestId: string, name: string, quantity = 1) => ({ materialId: `m-${name}`, name, quantity, unit: 'PIECE' as const, partRequestId });

describe('Ar-Ge tur 6 kalanları: onaylı parçalar kapanış formuna hazır gelir', () => {
  it('her onay bir kez eklenir; teknisyenin çıkardığı geri gelmez; yeni onay eklenir', () => {
    const d0 = emptyDraft();
    const d1 = withApprovedParts(d0, [part('r1', 'Kapı dedektörü', 2), part('r1', 'Kontak')]);
    expect(d1.parts.map((p) => [p.name, p.quantity])).toEqual([
      ['Kapı dedektörü', 2],
      ['Kontak', 1],
    ]);
    expect(d1.approvedPrefill).toEqual(['r1']);
    // Teknisyen birini çıkarır, miktarı değiştirir: paket yenilenince geri gelmez.
    const edited = { ...d1, parts: [{ ...d1.parts[0]!, quantity: 1 }] };
    const d2 = withApprovedParts(edited, [part('r1', 'Kapı dedektörü', 2), part('r1', 'Kontak')]);
    expect(d2).toBe(edited);
    // Form açıkken yeni onay (teklif) gelir: yalnız o eklenir.
    const d3 = withApprovedParts(d2, [part('r1', 'Kapı dedektörü', 2), part('quote:q1', 'Halat', 4)]);
    expect(d3.parts.map((p) => p.name)).toEqual(['Kapı dedektörü', 'Halat']);
    expect(d3.approvedPrefill).toEqual(['r1', 'quote:q1']);
    expect(withApprovedParts(d0, undefined)).toBe(d0);
  });
});

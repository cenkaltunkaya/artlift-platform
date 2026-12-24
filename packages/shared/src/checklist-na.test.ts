import { describe, expect, it } from 'vitest';
import { checklistNaDefaults, DEFAULT_CHECKLIST, unansweredItems } from './maintenance.js';

/** Denetim 24.12.2026, ekran-telefon-18: asansöre uymayan bölümler "yok" olarak hazır gelir. */
describe('checklistNaDefaults', () => {
  const ids = (g: string) => DEFAULT_CHECKLIST.find((x) => x.id === g)!.items.map((i) => i.id);

  it('makine daireli halatlı asansörde "Makine dairesiz ise" ve "Hidrolik kontrolü" yok sayılır', () => {
    const na = checklistNaDefaults(DEFAULT_CHECKLIST, 'TRACTION_MR');
    expect(Object.keys(na).sort()).toEqual([...ids('mrl'), ...ids('hyd')].sort());
    expect(new Set(Object.values(na))).toEqual(new Set(['NA']));
    // "Kalan maddeler uygun" yalnız cevapsız maddeleri doldurur: yok sayılanlar cevapsız değildir.
    const missing = unansweredItems(DEFAULT_CHECKLIST, na);
    expect(missing.some((id) => id.startsWith('mrl-') || id.startsWith('hyd-'))).toBe(false);
    expect(missing).toContain('mr-1');
  });

  it('makine dairesiz asansörde "Makine daireli ise" ve "Hidrolik kontrolü" yok sayılır', () => {
    expect(Object.keys(checklistNaDefaults(DEFAULT_CHECKLIST, 'TRACTION_MRL')).sort()).toEqual([...ids('mr'), ...ids('hyd')].sort());
  });

  it('hidrolik asansörde yalnız "Makine dairesiz ise" yok sayılır; hidrolik bölümü doldurulur', () => {
    expect(Object.keys(checklistNaDefaults(DEFAULT_CHECKLIST, 'HYDRAULIC')).sort()).toEqual(ids('mrl').sort());
  });

  it('tahrik tipi bilinmiyorsa ya da firma kendi bölümlerini yazdıysa hiçbir şey doldurulmaz', () => {
    expect(checklistNaDefaults(DEFAULT_CHECKLIST, null)).toEqual({});
    expect(checklistNaDefaults(DEFAULT_CHECKLIST, undefined)).toEqual({});
    expect(checklistNaDefaults([{ id: 'ozel', title: 'Özel bölüm', items: [{ id: 'ozel-1', title: 'Madde' }] }], 'TRACTION_MR')).toEqual({});
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QUICK_ITEM_KEYS, QUICK_MAX_PAGES, QUICK_PAGE_KEYS, quickMenuSchema, readMenuFavorites, readQuickMenu, resolveQuickMenu } from './quick-menu.js';

describe('Hızlı menü düzeni', () => {
  it('ayar yoksa varsayılan başlıklar ve izinli maddeler varsayılan sırada', () => {
    const r = resolveQuickMenu(null, ['fault', 'quote-REPAIR', 'leave']);
    expect(r.map((s) => [s.id, s.items.map((i) => i.key)])).toEqual([
      ['main', ['fault']],
      ['quotes', ['quote-REPAIR']],
      ['personal', ['leave']],
    ]);
  });
  it('izinsiz madde düşer; ayarda olmayan yeni madde varsayılan başlığının sonunda açık görünür', () => {
    const cfg = { sections: [{ id: 'c-a', title: 'Benim', items: [{ key: 'stock' }, { key: 'payment', off: true }] }, { id: 'main', items: [{ key: 'customer' }] }] };
    const r = resolveQuickMenu(cfg, ['payment', 'customer', 'fault', 'expense']);
    expect(r[0]).toEqual({ id: 'c-a', builtin: false, title: 'Benim', items: [{ key: 'payment', off: true }] });
    expect(r[1]!.items.map((i) => i.key)).toEqual(['customer', 'fault']);
    expect(r.find((s) => s.id === 'personal')!.items).toEqual([{ key: 'expense', off: false }]);
  });
  it('bilinmeyen anahtar ve yinelenen madde geçersiz', () => {
    expect(quickMenuSchema.safeParse({ sections: [{ id: 'main', items: [{ key: 'x' }] }] }).success).toBe(false);
    expect(quickMenuSchema.safeParse({ sections: [{ id: 'main', items: [{ key: 'fault' }, { key: 'fault' }] }] }).success).toBe(false);
    expect(quickMenuSchema.safeParse({ sections: [{ id: 'main', items: QUICK_ITEM_KEYS.map((key) => ({ key })) }] }).success).toBe(true);
  });

  it('sayfa maddesi (p:anahtar) kabul edilir; bilinmeyen sayfa, adres ya da betik reddedilir', () => {
    const ok = (key: string) => quickMenuSchema.safeParse({ sections: [{ id: 'main', items: [{ key }] }] }).success;
    expect(ok('p:cheques')).toBe(true);
    expect(ok('p:newUser')).toBe(true);
    expect(ok('p:yok')).toBe(false);
    expect(ok('p:/account/cheques')).toBe(false);
    expect(ok('p:https://kotu.example')).toBe(false);
    expect(ok('p:<script>')).toBe(false);
    expect(ok('cheques')).toBe(false);
    // Müşteri (portal) sayfaları eklenemez.
    expect(ok('p:portalHome')).toBe(false);
  });
  it(`en çok ${QUICK_MAX_PAGES} sayfa maddesi`, () => {
    const pages = QUICK_PAGE_KEYS.slice(0, QUICK_MAX_PAGES).map((k) => ({ key: `p:${k}` }));
    expect(quickMenuSchema.safeParse({ sections: [{ id: 'main', items: pages }] }).success).toBe(true);
    const more = QUICK_PAGE_KEYS.slice(0, QUICK_MAX_PAGES + 1).map((k) => ({ key: `p:${k}` }));
    expect(quickMenuSchema.safeParse({ sections: [{ id: 'main', items: more }] }).success).toBe(false);
  });
  it('sayfa maddesi yalnız ayardaysa ve izinliyse görünür; izin kalkınca gizlenir, bozuk madde düzeni bozmaz', () => {
    const cfg = { sections: [{ id: 'main', items: [{ key: 'p:cheques' }, { key: 'fault' }, { key: 'p:artik-yok' }, { key: 'p:staffCards', off: true }] }] };
    const r = resolveQuickMenu(cfg as never, ['fault', 'p:cheques', 'p:staffCards', 'p:timesheets']);
    expect(r[0]!.items).toEqual([
      { key: 'p:cheques', off: false },
      { key: 'fault', off: false },
      { key: 'p:staffCards', off: true },
    ]);
    // Ayarda olmayan izinli sayfa kendiliğinden eklenmez.
    expect(r.flatMap((s) => s.items).some((i) => i.key === 'p:timesheets')).toBe(false);
    // İzin kalktı: madde gizlenir.
    expect(resolveQuickMenu(cfg as never, ['fault'])[0]!.items.map((i) => i.key)).toEqual(['fault']);
  });
  it('adı değişen sayfa (Teklif takip → Teklifler ile birleşti) kayıtlı düzende kaybolmaz, iki kez de görünmez', () => {
    expect(readMenuFavorites(['faults', 'quoteTracking', 'customers', 'quotes'])).toEqual(['faults', 'quotes', 'customers']);
    const main = (keys: string[]) => ({ sections: [{ id: 'main', items: keys.map((key) => ({ key })) }] });
    expect(readQuickMenu(main(['fault', 'p:quoteTracking']))!.sections[0]!.items.map((i) => i.key)).toEqual(['fault', 'p:quotes']);
    expect(readQuickMenu(main(['p:quoteTracking', 'p:quotes']))!.sections[0]!.items.map((i) => i.key)).toEqual(['p:quotes']);
    expect(readQuickMenu(null)).toBeNull();
  });
  it('web menüsündeki (nav.ts) her şirket tarafı sayfa eklenebilir listede', () => {
    const nav = readFileSync(fileURLToPath(new URL('../../../apps/web/src/components/nav.ts', import.meta.url)), 'utf8');
    const keys = nav
      .split('\n')
      .filter((l) => !l.includes("audience: 'customer'"))
      .flatMap((l) => [...l.matchAll(/href: '[^']*', key: '(\w+)'/g)].map((m) => m[1]!));
    expect(keys.length).toBeGreaterThan(50);
    const known = new Set<string>(QUICK_PAGE_KEYS);
    expect(keys.filter((k) => !known.has(k))).toEqual([]);
  });
});

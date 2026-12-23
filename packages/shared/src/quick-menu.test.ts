import { describe, expect, it } from 'vitest';
import { QUICK_ITEM_KEYS, quickMenuSchema, resolveQuickMenu } from './quick-menu.js';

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
});

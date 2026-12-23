import { describe, expect, it } from 'vitest';
import { mobileQuickMenu, sanitizeQuickMenu } from './quick-menu';

const TECH = ['fault.claim', 'maintenance.perform', 'fault.open', 'payment.collect', 'leave.request', 'expense.submit'];
const OFFICE = ['fault.read', 'fault.open', 'customer.create', 'payment.collect', 'payment.read', 'quote.create', 'quote.read', 'stock.move'];

describe('uygulamada Hızlı oluştur', () => {
  it('ayar yoksa varsayılan düzen; saha tarafında uygulama ekranı olanlar uygulamada, diğerleri web\'de açılır', () => {
    const m = mobileQuickMenu(null, TECH, 'field');
    expect(m.map((s) => s.id)).toEqual(['main', 'personal']);
    expect(m[0]!.items.map((i) => [i.key, i.target.kind, i.target.path])).toEqual([
      ['maintenance', 'app', '/field/scan'],
      ['fault', 'app', '/field/new-fault'],
      ['payment', 'app', '/field/payments/new'],
    ]);
    expect(m[1]!.items.map((i) => [i.key, i.target.kind])).toEqual([
      ['leave', 'web'],
      ['expense', 'web'],
    ]);
  });

  it('kayıtlı düzen: aynı sıra, kişisel başlık, kapalı madde gizli, maddesi kalmayan başlık görünmez', () => {
    const cfg = {
      sections: [
        { id: 'c-sik', title: 'Sık kullanılanlar', items: [{ key: 'quote-REPAIR' }, { key: 'fault' }] },
        { id: 'main', title: null, items: [{ key: 'payment', off: true }, { key: 'customer' }] },
        { id: 'quotes', title: 'Teklifler', items: QUOTES_OFF },
      ],
    };
    const m = mobileQuickMenu(cfg, OFFICE, 'office');
    expect(m.map((s) => [s.id, s.title])).toEqual([
      ['c-sik', 'Sık kullanılanlar'],
      ['main', null],
    ]);
    expect(m[0]!.items.map((i) => i.key)).toEqual(['quote-REPAIR', 'fault']);
    // Ofis tarafında arıza aç web'de (uygulamada ofis arıza açma ekranı yok); ayarda olmayan stok sonda açık.
    expect(m[0]!.items[1]!.target).toEqual({ kind: 'web', path: '/faults/new' });
    expect(m[1]!.items.map((i) => i.key)).toEqual(['customer', 'stock']);
  });

  it('bilinmeyen madde türü ("sayfa" vb.) ve bilinmeyen anahtar atlanır; düzenin geri kalanı korunur', () => {
    const cfg = {
      sections: [
        { id: 'c-x', title: 'Benim', items: [{ type: 'page', key: 'page-notes', path: '/notes' }, { type: 'page', key: 'fault' }, { key: 'payment' }, { key: 'yok-boyle' }, 'bozuk'] },
        { id: 'main', items: [{ key: 'fault' }] },
        { id: 'BOZUK id', items: [] },
      ],
    };
    const s = sanitizeQuickMenu(cfg);
    expect(s).toEqual({ sections: [{ id: 'c-x', title: 'Benim', items: [{ key: 'payment' }] }, { id: 'main', title: null, items: [{ key: 'fault' }] }] });
    const m = mobileQuickMenu(cfg, TECH, 'field');
    expect(m[0]!.items.map((i) => i.key)).toEqual(['payment']);
    expect(m[1]!.items.map((i) => i.key)).toEqual(['fault', 'maintenance']);
  });

  it('bozuk ayar varsayılana döner; izni olmayan madde görünmez (bu rol teklif maddesini görmemeli)', () => {
    expect(sanitizeQuickMenu('x')).toBeNull();
    expect(sanitizeQuickMenu({ sections: [{ id: 'c-a', items: [] }] })).toBeNull();
    const m = mobileQuickMenu({ sections: [{ id: 'quotes', items: [{ key: 'quote-REPAIR' }] }] }, TECH, 'field');
    expect(m.flatMap((s) => s.items.map((i) => i.key))).not.toContain('quote-REPAIR');
    expect(mobileQuickMenu(null, ['portal.message'], 'field')).toEqual([]);
  });
});

const QUOTES_OFF = ['MAINTENANCE', 'REVISION', 'INSTALLATION', 'PARTS'].map((t) => ({ key: `quote-${t}`, off: true }));

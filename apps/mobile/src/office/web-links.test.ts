import { describe, expect, it } from 'vitest';
import { officeLinks } from './web-links';

describe('mobil-26 (5) — ofis "Diğer" bağlantıları yetkiye göre', () => {
  it('yetkisi olmayan bağlantıyı görmez', () => {
    expect(officeLinks(['fault.read']).map((l) => l.key)).toEqual([]);
    expect(officeLinks(['quote.read']).map((l) => l.key)).toEqual(['approvals', 'quotes']);
  });
  it('ayar ve stok yalnız izni olana', () => {
    const keys = officeLinks(['settings.read', 'stock.read', 'report.dashboard']).map((l) => l.key);
    expect(keys).toEqual(['stock', 'reports', 'settings']);
  });
  it('işlenemeyen saha kayıtları yalnız field.unprocessed ile', () => {
    expect(officeLinks(['field.unprocessed']).map((l) => l.key)).toEqual(['approvals', 'unprocessed']);
  });
});

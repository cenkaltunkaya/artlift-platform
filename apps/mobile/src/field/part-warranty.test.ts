import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../offline/memory-db';
import { json, makeApi } from '../test/fakes';
import { activeWarranties, loadPartWarranties } from './part-warranty';

const w = { materialId: 'm1', code: 'P-1', name: 'Kapı kilidi', usedOn: '2026-01-10', warrantyUntil: '2027-01-10' };

describe('urun-19 — parça garantisi uyarısı', () => {
  it('sunucudan gelir, telefonda saklanır; çekim yokken son bilinen liste kullanılır', async () => {
    let online = true;
    const { api, calls } = makeApi(() => (online ? json(200, { items: [w] }) : 'NETWORK'));
    api.setAccessToken('t');
    const db = new MemoryDb();
    expect(await loadPartWarranties(api, db, 'e1')).toEqual([w]);
    expect(calls[0]!.url).toContain('/elevators/e1/part-warranties');
    online = false;
    expect(await loadPartWarranties(api, db, 'e1')).toEqual([w]);
    expect(await loadPartWarranties(api, db, 'e2')).toEqual([]);
  });
  it('yetki yoksa (403) boş döner, form engellenmez', async () => {
    const { api } = makeApi(() => json(403, { code: 'FORBIDDEN', messageKey: 'errors.forbidden' }));
    api.setAccessToken('t');
    expect(await loadPartWarranties(api, new MemoryDb(), 'e1')).toEqual([]);
  });
  it('süresi dolan parça uyarı vermez (bitiş günü dahil)', () => {
    expect(activeWarranties([w], '2027-01-10').get('m1')).toEqual(w);
    expect(activeWarranties([w], '2027-01-11').size).toBe(0);
  });
});

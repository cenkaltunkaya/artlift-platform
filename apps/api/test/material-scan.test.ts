import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Malzeme QR etiketi ve okutma (20.12.2026): kodla (harf farkı yok) ya da barkodla bulunur; etiketler raf sırasıyla gelir. */
let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

describe('malzeme okutma ve etiket', () => {
  it('kod ya da barkodla bulur; etiketler süzgeç ve raf sırasıyla gelir', async () => {
    const a = (await owner.post('/materials', { name: 'TEST Kapı kontağı', unit: 'PIECE', barcode: '8690000000017', shelfLocation: 'B2', category: 'Kapı', purchasePrice: '42.50' })).body;
    const b = (await owner.post('/materials', { name: 'TEST Fotosel', unit: 'PIECE', shelfLocation: 'A1', category: 'Kapı' })).body;
    const c = (await owner.post('/materials', { name: 'TEST Halat', unit: 'METER', category: 'Halat' })).body;

    const byCode = await owner.get(`/materials/by-code/${a.code.toLowerCase()}`);
    expect(byCode.status).toBe(200);
    expect(byCode.body).toMatchObject({ id: a.id, name: 'TEST Kapı kontağı', totalQuantity: 0 });
    expect((await owner.get('/materials/by-code/8690000000017')).body.id).toBe(a.id);
    expect((await owner.get('/materials/by-code/YOK-1')).status).toBe(404);

    const all = await owner.post('/materials/labels', {});
    expect(all.status).toBe(201);
    expect(all.body.map((l: { id: string }) => l.id)).toEqual([b.id, a.id, c.id]);
    expect(all.body[0]).toEqual({ id: b.id, code: b.code, name: 'TEST Fotosel', unit: 'PIECE', shelfLocation: 'A1', category: 'Kapı' });
    expect((await owner.post('/materials/labels', { category: 'halat' })).body.map((l: { id: string }) => l.id)).toEqual([c.id]);
    expect((await owner.post('/materials/labels', { ids: [a.id] })).body).toHaveLength(1);
    expect((await owner.post('/materials/labels', { ids: ['x'] })).status).toBe(422);

    // Arşivdeki malzemenin etiketi basılmaz ama okutulunca bulunur (rafta duruyor olabilir).
    await owner.post(`/materials/${c.id}/archive`, {});
    expect((await owner.post('/materials/labels', { category: 'Halat' })).body).toHaveLength(0);
    expect((await owner.get(`/materials/by-code/${c.code}`)).body.id).toBe(c.id);
  });

  it('yetki: okutma stok görenlere, etiket depoyu yönetene; başka firma bulamaz', async () => {
    const m = (await owner.post('/materials', { name: 'TEST Buton', unit: 'PIECE', purchasePrice: '10.00' })).body;
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.get(`/materials/by-code/${m.code}`)).status).toBe(403);
    expect((await tech.client.post('/materials/labels', {})).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const seen = await office.client.get(`/materials/by-code/${m.code}`);
    expect(seen.status).toBe(200);
    expect(seen.body.purchasePrice ?? null).toBeNull();
    expect((await office.client.post('/materials/labels', {})).status).toBe(403);
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    expect((await wh.client.post('/materials/labels', {})).status).toBe(201);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/materials/by-code/${m.code}`)).status).toBe(404);
  });
});

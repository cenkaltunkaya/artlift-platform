import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Kullanıcı denemesi (20.12): "Kapı" / "kapı " yazım farkı iki ayrı kategori yaratmasın. */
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

describe('malzeme kategorisi yazımı', () => {
  it('büyük-küçük harf ve boşluk farkı ilk yazıma bağlanır; süzgeçte tek seçenek', async () => {
    const a = await owner.post('/materials', { name: 'TEST A', unit: 'PIECE', category: 'Kapı  Ekipmanı' });
    expect(a.body.category).toBe('Kapı Ekipmanı');
    const b = await owner.post('/materials', { name: 'TEST B', unit: 'PIECE', category: ' KAPI ekipmanı ' });
    expect(b.body.category).toBe('Kapı Ekipmanı');
    const c = await owner.post('/materials', { name: 'TEST C', unit: 'PIECE', category: 'Halat' });
    const upd = await owner.patch(`/materials/${c.body.id}`, { category: 'kapı ekipmanı', version: c.body.version });
    expect(upd.body.category).toBe('Kapı Ekipmanı');
    expect((await owner.get('/materials/categories')).body).toEqual(['Kapı Ekipmanı']);
    expect((await owner.get('/materials?category=KAPI%20EKIPMANI')).status).toBe(200);
  });
});

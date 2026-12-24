import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026 (urun-21): ilk kurulum adımları kartı. */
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

type Step = { key: string; done: boolean; count?: number; total?: number; optional?: boolean };
const step = (body: { steps: Step[] }, key: string) => body.steps.find((s) => s.key === key)!;

describe('Kurulum adımları', () => {
  it('boş firmada hiçbir adım bitmemiş; veri girildikçe sayılar ve "bitti" işaretleri ilerler', async () => {
    const empty = (await owner.get('/setup/progress')).body;
    expect(empty).toMatchObject({ dismissed: false, complete: false, done: 0, total: 10 });
    expect(empty.steps.map((s: Step) => s.key)).toEqual(['company', 'workHours', 'staff', 'vehicles', 'customers', 'buildings', 'elevators', 'contracts', 'materials', 'openingBalances']);
    expect(step(empty, 'staff')).toMatchObject({ done: false, count: 0 });
    expect(step(empty, 'contracts')).toMatchObject({ done: false, count: 0, total: 0 });

    await owner.put('/settings', { companyName: 'Artlift Asansör', phone: '0224 000 00 00', address: 'Nilüfer / Bursa', taxNumber: '1234567890' });
    await owner.put('/settings/work-hours', DEFAULT_WORK_HOURS);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    await owner.post('/depots', { type: 'VEHICLE', name: 'Araç', userId: tech.id, plate: '16 ABC 123' });
    const c = (await owner.post('/customers', { name: 'Gül Apartmanı' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gül Apt.' })).body;
    await owner.post('/elevators', { buildingId: b.id, name: 'A' });
    await owner.post('/elevators', { buildingId: b.id, name: 'B' });
    await owner.post('/materials', { name: 'Kapı kilidi', unit: 'PIECE', salePrice: 800, vatRate: 20 });

    const p = (await owner.get('/setup/progress')).body;
    for (const k of ['company', 'workHours', 'staff', 'vehicles', 'customers', 'buildings', 'elevators', 'materials']) expect(step(p, k).done, k).toBe(true);
    expect(step(p, 'staff').count).toBe(1);
    expect(step(p, 'elevators').count).toBe(2);
    // Sözleşmesi olmayan asansör varken sözleşme adımı bitmez: "2 asansörün 0'ının sözleşmesi var"
    expect(step(p, 'contracts')).toMatchObject({ done: false, count: 0, total: 2 });
    expect(step(p, 'openingBalances')).toMatchObject({ done: false, count: 0, total: 1, optional: true });
    expect(p.complete).toBe(false);
    // Yanıtta ad, telefon, tutar yok: yalnız sayılar
    expect(JSON.stringify(p)).not.toMatch(/Gül|0533|0224/);
  });

  it('kart kapatılır ve geri açılır; işlem geçmişine yazılır', async () => {
    expect((await owner.post('/setup/dismiss')).body.dismissed).toBe(true);
    expect((await owner.get('/setup/progress')).body.dismissed).toBe(true);
    expect((await owner.post('/setup/reopen')).body.dismissed).toBe(false);
    const audit = (await owner.get('/audit-logs?action=settings.setup_dismiss')).body.items as { action: string }[];
    expect(audit.some((a) => a.action === 'settings.setup_dismiss')).toBe(true);
    // Kapatmak başka ayarları (mesai) etkilemez
    await owner.put('/settings/work-hours', DEFAULT_WORK_HOURS);
    await owner.post('/setup/dismiss');
    expect(step((await owner.get('/setup/progress')).body, 'workHours').done).toBe(true);
  });

  it('yetki: ofis ve teknisyen göremez, kapatamaz; firmalar birbirinin sayısını görmez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    for (const c of [office.client, tech.client]) {
      expect((await c.get('/setup/progress')).status).toBe(403);
      expect((await c.post('/setup/dismiss')).status).toBe(403);
    }
    await owner.post('/customers', { name: 'Gül Apartmanı' });
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const p = (await other.get('/setup/progress')).body;
    expect(step(p, 'customers')).toMatchObject({ done: false, count: 0 });
    expect(step(p, 'staff').count).toBe(0);
    await owner.post('/setup/dismiss');
    expect((await other.get('/setup/progress')).body.dismissed).toBe(false);
  });
});

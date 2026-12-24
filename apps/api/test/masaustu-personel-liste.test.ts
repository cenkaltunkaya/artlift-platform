import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** 24.12.2026 denetim (ekran-masaustu-para-10): personel listesi bilgisayarda tablo; ek sütunlar izne bağlı. */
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

type Row = { id: string; roles: string[]; leaveBalance?: string | null; pendingRequests?: number; openAssets?: number };

describe('personel listesi: rol, kalan izin, bekleyen talep, zimmet', () => {
  it('yetkili hepsini görür; bekleyen izin talebi sayılır; yalnız personel okuyan role izin/talep/zimmet alanları gönderilmez; teknisyen listeyi alamaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const today = istanbulDate();
    const leave = await tech.client.post('/leave', { type: 'ANNUAL', startDate: today, endDate: today });
    expect(leave.status, JSON.stringify(leave.body)).toBe(201);

    const list = (await owner.get('/staff')).body as Row[];
    const row = list.find((r) => r.id === tech.id)!;
    expect(row.roles).toEqual(['Teknisyen']);
    expect(row.pendingRequests).toBe(1);
    expect(row.openAssets).toBe(0);
    expect(typeof row.leaveBalance).toBe('string');

    expect((await owner.post('/roles', { name: 'Yalnız personel okur', side: 'COMPANY', permissions: ['staff.read'] })).status).toBe(201);
    const reader = await createStaff(app, owner, 'Yalnız personel okur', '0533 777 77 77');
    const limited = ((await reader.client.get('/staff')).body as Row[]).find((r) => r.id === tech.id)!;
    expect(limited.roles).toEqual(['Teknisyen']);
    expect('leaveBalance' in limited).toBe(false);
    expect('pendingRequests' in limited).toBe(false);
    expect('openAssets' in limited).toBe(false);

    expect((await tech.client.get('/staff')).status).toBe(403);
  });
});

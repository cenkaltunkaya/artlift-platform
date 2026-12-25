import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate, weekStartOf } from '@artlift/shared';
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

type Row = { id: string; roles: string[]; leaveBalance?: string | null; pendingRequests?: number; openAssets?: number; account?: { lastLoginAt: string | null; totpEnabled: boolean } };

describe('personel listesi: rol, kalan izin, bekleyen talep, zimmet', () => {
  it('yetkili hepsini görür; bekleyen izin talebi sayılır; yalnız personel okuyan role izin/talep/zimmet alanları gönderilmez; teknisyen listeyi alamaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    // Hafta sonu ya da tatilde çalışınca "iş günü yok" denmesin: izin iki hafta sonraki pazartesi için istenir.
    const monday = addDays(weekStartOf(istanbulDate()), 14);
    const leave = await tech.client.post('/leave', { type: 'ANNUAL', startDate: monday, endDate: monday });
    expect(leave.status, JSON.stringify(leave.body)).toBe(201);

    const list = (await owner.get('/staff')).body as Row[];
    const row = list.find((r) => r.id === tech.id)!;
    expect(row.roles).toEqual(['Teknisyen']);
    expect(row.pendingRequests).toBe(1);
    expect(row.openAssets).toBe(0);
    expect(typeof row.leaveBalance).toBe('string');
    // urun-30: giriş bilgisi aynı listede, yalnız hesap izni (user.read) olana.
    expect(row.account?.totpEnabled).toBe(false);
    expect(row.account?.lastLoginAt).toEqual(expect.any(String));

    expect((await owner.post('/roles', { name: 'Yalnız personel okur', side: 'COMPANY', permissions: ['staff.read'] })).status).toBe(201);
    const reader = await createStaff(app, owner, 'Yalnız personel okur', '0533 777 77 77');
    const limited = ((await reader.client.get('/staff')).body as Row[]).find((r) => r.id === tech.id)!;
    expect(limited.roles).toEqual(['Teknisyen']);
    expect('leaveBalance' in limited).toBe(false);
    expect('pendingRequests' in limited).toBe(false);
    expect('openAssets' in limited).toBe(false);
    expect('account' in limited).toBe(false);
    expect('lastLoginAt' in limited).toBe(false);
    expect((await reader.client.get('/users')).status).toBe(403);

    expect((await tech.client.get('/staff')).status).toBe(403);
  });
});

describe('24.12.2026 denetim (ekran-masaustu-para-13) — onay kutusunda izin uyarıları', () => {
  it('izin isteyen o hafta nöbetçiyse ve aynı günlerde başkası izinliyse onay satırında yazar', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const monday = addDays(weekStartOf(istanbulDate()), 14);
    expect((await owner.put(`/on-call/${monday}`, { userId: tech.id })).status).toBe(200);
    const a = await tech.client.post('/leave', { type: 'ANNUAL', startDate: addDays(monday, 1), endDate: addDays(monday, 2) });
    const b = await tech2.client.post('/leave', { type: 'ANNUAL', startDate: addDays(monday, 2), endDate: addDays(monday, 2) });
    expect([a.status, b.status]).toEqual([201, 201]);
    type L = { id: string; days: string; onCall: boolean; othersOnLeave: string[] };
    const leaves = (await owner.get('/staff/approvals')).body.leaves as L[];
    const la = leaves.find((l) => l.id === a.body.id)!;
    const lb = leaves.find((l) => l.id === b.body.id)!;
    expect(la).toMatchObject({ onCall: true, othersOnLeave: ['Test Teknisyen'] });
    expect(lb).toMatchObject({ onCall: false, othersOnLeave: ['Test Teknisyen'] });
    // Onay yetkisi olmayan (teknisyen) kutuda başkasının iznini görmez.
    const mine = await tech2.client.get('/staff/approvals');
    expect(mine.status === 403 || (mine.body.leaves as L[]).length === 0).toBe(true);
  });
});

import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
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

/** Denetim 24.12.2026 (urun-18): firma belgeleri. */
describe('Firma belgeleri', () => {
  it('belge eklenir, durum bitiş tarihine göre hesaplanır; 60 ve 30 gün kala hatırlatma görevi; düzenleme ve silme', async () => {
    const today = istanbulDate();
    expect((await owner.get('/company-documents')).body).toEqual([]);
    expect((await owner.post('/company-documents', { name: '' })).status).toBe(422);
    const far = await owner.post('/company-documents', { name: 'TSE Hizmet Yeterlilik Belgesi', docNo: 'HYB-16-123', validUntil: addDays(today, 200) });
    expect(far.status).toBe(201);
    expect(far.body[0]).toMatchObject({ name: 'TSE Hizmet Yeterlilik Belgesi', docNo: 'HYB-16-123', validUntil: addDays(today, 200), state: 'VALID', reminderCount: 2 });
    const mine = async () => ((await owner.get('/tasks?view=mine')).body.items as { title: string; dueAt: string; status: string }[]).filter((t) => t.title.startsWith('Firma belgesi') && t.status === 'OPEN');
    expect((await mine()).map((t) => istanbulDate(new Date(t.dueAt))).sort()).toEqual([addDays(today, 140), addDays(today, 170)]);

    // 45 gün kalan belge: "yakında bitiyor", yalnız 30 gün hatırlatması açılır; süresi geçmiş: EXPIRED, görev yok; tarihsiz: NO_DATE
    await owner.post('/company-documents', { name: 'Sorumluluk sigortası', validUntil: addDays(today, 45) });
    await owner.post('/company-documents', { name: 'Eski yetki belgesi', validUntil: addDays(today, -3) });
    const list = (await owner.post('/company-documents', { name: 'Süresiz belge' })).body as { id: string; name: string; state: string; reminderCount: number; version: number }[];
    const by = (n: string) => list.find((d) => d.name === n)!;
    expect(by('Sorumluluk sigortası')).toMatchObject({ state: 'DUE_SOON', reminderCount: 1 });
    expect(by('Eski yetki belgesi')).toMatchObject({ state: 'EXPIRED', reminderCount: 0 });
    expect(by('Süresiz belge')).toMatchObject({ state: 'NO_DATE', reminderCount: 0 });
    expect(await mine()).toHaveLength(3);

    // Tarih değişince eski görevler iptal, yenileri açılır; eski sürüm reddedilir
    const doc = by('TSE Hizmet Yeterlilik Belgesi');
    const upd = await owner.put(`/company-documents/${doc.id}`, { name: doc.name, docNo: 'HYB-16-123', validUntil: addDays(today, 400), version: doc.version });
    expect(upd.status).toBe(200);
    expect((await mine()).map((t) => istanbulDate(new Date(t.dueAt))).sort()).toEqual([addDays(today, 15), addDays(today, 340), addDays(today, 370)].sort());
    expect((await owner.put(`/company-documents/${doc.id}`, { name: 'X', version: doc.version })).body.code).toBe('VERSION_CONFLICT');

    const del = await owner.post(`/company-documents/${doc.id}/delete`);
    expect(del.status).toBe(200);
    expect((del.body as { id: string }[]).some((d) => d.id === doc.id)).toBe(false);
    expect(await mine()).toHaveLength(1);
    expect((await owner.post(`/company-documents/${doc.id}/delete`)).status).toBe(404);
  });

  it('yetki: ofis görür ama ekleyemez, düzenleyemez, silemez; teknisyen göremez; başka firma göremez ve değiştiremez', async () => {
    const docs = (await owner.post('/company-documents', { name: 'TSE HYB' })).body as { id: string; version: number }[];
    const id = docs[0]!.id;
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await office.client.get('/company-documents')).body).toHaveLength(1);
    expect((await office.client.post('/company-documents', { name: 'X' })).status).toBe(403);
    expect((await office.client.put(`/company-documents/${id}`, { name: 'X', version: 1 })).status).toBe(403);
    expect((await office.client.post(`/company-documents/${id}/delete`)).status).toBe(403);
    expect((await tech.client.get('/company-documents')).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/company-documents')).body).toEqual([]);
    expect((await other.put(`/company-documents/${id}`, { name: 'Sızma', version: 1 })).status).toBe(404);
    expect((await other.post(`/company-documents/${id}/delete`)).status).toBe(404);
  });
});

describe('Firma belgesi dosyası (urun-18)', () => {
  const PDF = Buffer.from('%PDF-1.4\n%deneme\n');
  const upload = (c: Client, id: string, buf: Buffer, name: string, type: string) =>
    c.agent.post(`/api/v1/company-documents/${id}/file`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).attach('file', buf, { filename: name, contentType: type });

  it('PDF yüklenir, açılır, değişir, ayrılır; tür denetlenir; belge silinince dosya açılmaz', async () => {
    const id = (await owner.post('/company-documents', { name: 'TSE HYB' })).body[0].id as string;
    expect((await owner.get(`/company-documents/${id}/file`)).status).toBe(404);
    expect((await upload(owner, id, Buffer.from('<html></html>'), 'belge.pdf', 'application/pdf')).body.code).toBe('INVALID_FILE_TYPE');
    const r = await upload(owner, id, PDF, 'hyb.pdf', 'application/pdf');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body[0].file).toMatchObject({ name: 'hyb.pdf', mime: 'application/pdf', size: PDF.length });
    expect(JSON.stringify(r.body)).not.toContain('storageKey');
    const got = await owner.get(`/company-documents/${id}/file`);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toContain('application/pdf');
    // Bilgi düzeltilince dosya kalır.
    const row = (await owner.get('/company-documents')).body[0];
    expect((await owner.put(`/company-documents/${id}`, { name: 'TSE HYB 2027', version: row.version })).body[0].file).toMatchObject({ name: 'hyb.pdf' });
    const second = await upload(owner, id, PDF, 'hyb-yeni.pdf', 'application/pdf');
    expect(second.body[0].file.name).toBe('hyb-yeni.pdf');
    expect((await owner.post(`/company-documents/${id}/file/remove`)).body[0].file).toBeNull();
    expect((await owner.get(`/company-documents/${id}/file`)).status).toBe(404);
    await upload(owner, id, PDF, 'hyb.pdf', 'application/pdf');
    await owner.post(`/company-documents/${id}/delete`);
    expect((await owner.get(`/company-documents/${id}/file`)).status).toBe(404);
  });

  it('yetki: ofis açar ama yükleyemez ve ayıramaz; teknisyen ve başka firma açamaz', async () => {
    const id = (await owner.post('/company-documents', { name: 'TSE HYB' })).body[0].id as string;
    await upload(owner, id, PDF, 'hyb.pdf', 'application/pdf');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await office.client.get(`/company-documents/${id}/file`)).status).toBe(200);
    expect((await upload(office.client, id, PDF, 'x.pdf', 'application/pdf')).status).toBe(403);
    expect((await office.client.post(`/company-documents/${id}/file/remove`)).status).toBe(403);
    expect((await tech.client.get(`/company-documents/${id}/file`)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/company-documents/${id}/file`)).status).toBe(404);
    expect((await upload(other, id, PDF, 'x.pdf', 'application/pdf')).status).toBe(404);
  });
});

/** Denetim 24.12.2026 (urun-33): kayıtlı liste görünümleri (kişiye özel). */
describe('Kayıtlı görünümler', () => {
  it('görünüm kaydedilir, sayfasına göre listelenir, silinir; aynı ad ve geçersiz adres reddedilir', async () => {
    expect((await owner.get('/me/saved-views?path=/faults')).body).toEqual([]);
    const a = await owner.post('/me/saved-views', { name: 'Nilüfer açık arızalar', path: '/faults', query: 'tab=open&region=Nil%C3%BCfer' });
    expect(a.status).toBe(201);
    expect(a.body).toHaveLength(1);
    expect(a.body[0]).toMatchObject({ name: 'Nilüfer açık arızalar', path: '/faults', query: 'tab=open&region=Nil%C3%BCfer' });
    expect((await owner.post('/me/saved-views', { name: 'nilüfer AÇIK arızalar', path: '/faults', query: 'tab=open' })).body.code).toBe('SAVED_VIEW_NAME_TAKEN');
    // Başka sayfanın görünümü karışmaz
    await owner.post('/me/saved-views', { name: 'Geciken bakımlar', path: '/maintenance', query: 'flag=OVERDUE' });
    expect((await owner.get('/me/saved-views?path=/faults')).body).toHaveLength(1);
    expect((await owner.get('/me/saved-views?path=/maintenance')).body).toHaveLength(1);
    // Bilinmeyen sayfa, başka siteye giden ya da yeni adres başlatan sorgu, boş sorgu reddedilir
    for (const bad of [
      { name: 'x', path: '/settings', query: 'a=1' },
      { name: 'x', path: 'https://kotu.site', query: 'a=1' },
      { name: 'x', path: '/faults', query: 'a=1#//kotu.site' },
      { name: 'x', path: '/faults', query: '/../users' },
      { name: 'x', path: '/faults', query: 'a=1\\kotu' },
      { name: 'x', path: '/faults', query: '' },
      { name: '', path: '/faults', query: 'a=1' },
    ])
      expect((await owner.post('/me/saved-views', bad)).status, JSON.stringify(bad)).toBe(422);
    expect((await owner.get('/me/saved-views?path=/settings')).status).toBe(422);
    const del = await owner.post(`/me/saved-views/${a.body[0].id}/delete`);
    expect(del.status).toBe(200);
    expect(del.body).toEqual([]);
    expect((await owner.post(`/me/saved-views/${a.body[0].id}/delete`)).status).toBe(404);
  });

  it('yetki: görünüm kişiye özeldir — başkası göremez ve silemez; başka firma erişemez; sayfa başına sınır', async () => {
    const mine = (await owner.post('/me/saved-views', { name: 'Benim', path: '/faults', query: 'tab=open' })).body as { id: string }[];
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.get('/me/saved-views?path=/faults')).body).toEqual([]);
    expect((await office.client.post(`/me/saved-views/${mine[0]!.id}/delete`)).status).toBe(404);
    // Ofis aynı adla kendi görünümünü kaydedebilir (ad çakışması kişi içindedir)
    expect((await office.client.post('/me/saved-views', { name: 'Benim', path: '/faults', query: 'tab=mine' })).status).toBe(201);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/me/saved-views?path=/faults')).body).toEqual([]);
    expect((await other.post(`/me/saved-views/${mine[0]!.id}/delete`)).status).toBe(404);
    expect((await owner.get('/me/saved-views?path=/faults')).body).toHaveLength(1);
    for (let i = 0; i < 11; i++) expect((await owner.post('/me/saved-views', { name: `G${i}`, path: '/faults', query: `q=${i}` })).status).toBe(201);
    expect((await owner.post('/me/saved-views', { name: 'Fazla', path: '/faults', query: 'q=x' })).body.code).toBe('SAVED_VIEW_LIMIT');
  });
});

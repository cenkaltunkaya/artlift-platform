import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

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

async function seedTree(c: Client) {
  const customer = await c.post('/customers', { name: 'TOFAŞ Türk Otomobil Fabrikası A.Ş.', code: '2192', phone: '0532 740 97 76', taxNumber: '1234567890' });
  expect(customer.status).toBe(201);
  const building = await c.post('/buildings', { customerId: customer.body.id, name: 'Pres Birimi', region: 'Osmangazi', latitude: '40.2', longitude: 29.01 });
  expect(building.status).toBe(201);
  const elevator = await c.post('/elevators', { buildingId: building.body.id, name: 'Pres - Yük', type: 'FREIGHT', capacityKg: '2000', identityNo: '261389548-1', labelColor: 'BLUE', labelValidUntil: '2027-07-05' });
  expect(elevator.status).toBe(201);
  return { customer: customer.body, building: building.body, elevator: elevator.body };
}

describe('Cari > Bina > Asansör', () => {
  it('kayıtlar oluşturulur; asansöre değişmez kod verilir; sayılar listede görünür', async () => {
    const { customer, building, elevator } = await seedTree(owner);
    expect(customer.phone).toBe('+905327409776');
    expect(building.latitude).toBe(40.2);
    expect(elevator.code).toBe('AL-00001');
    expect(elevator.capacityKg).toBe(2000);
    expect(elevator.labelValidUntil).toBe('2027-07-05');
    expect(elevator.building.customer.name).toContain('TOFAŞ');

    const second = await owner.post('/elevators', { buildingId: building.id, name: 'Pres - İnsan' });
    expect(second.body.code).toBe('AL-00002');
    const upd = await owner.patch(`/elevators/${second.body.id}`, { version: second.body.version, name: 'Pres - Personel', code: 'AL-99999' });
    expect(upd.status).toBe(200);
    expect(upd.body.code).toBe('AL-00002');

    const list = await owner.get('/customers');
    expect(list.body.items[0]).toMatchObject({ buildingCount: 1, elevatorCount: 2 });
  });

  it('Türkçe harfsiz ve kelime kelime arama çalışır (asansör listesinde bina/cari adıyla da)', async () => {
    await seedTree(owner);
    await owner.post('/customers', { name: 'Özel Işık Apartmanı' });
    expect((await owner.get('/customers?q=ozel%20isik')).body.items).toHaveLength(1);
    expect((await owner.get('/customers?q=0532%20740')).body.items).toHaveLength(1);
    expect((await owner.get('/elevators?q=tofas%20pres')).body.items).toHaveLength(1);
    expect((await owner.get('/elevators?q=AL-00001')).body.items).toHaveLength(1);
    expect((await owner.get('/elevators?region=Osmangazi')).body.items).toHaveLength(1);
    expect((await owner.get('/buildings/regions')).body).toEqual([{ region: 'Osmangazi', count: 1 }]);
  });

  it('cari kodu benzersizdir (büyük/küçük harf fark etmez); mükerrer uyarısı döner', async () => {
    await seedTree(owner);
    await owner.post('/customers', { name: 'A', code: 'p-100' });
    const dup = await owner.post('/customers', { name: 'B', code: 'P-100' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('CUSTOMER_CODE_TAKEN');
    const d = await owner.get('/customers/duplicates?taxNumber=1234567890&name=tofas');
    expect(d.body).toHaveLength(1);
    const e = await owner.get('/elevators/duplicates?identityNo=261389548-1');
    expect(e.body).toHaveLength(1);
  });

  it('cari arşivlenince bina ve asansörleri de arşivlenir; geri alınca birlikte döner', async () => {
    const { customer, building, elevator } = await seedTree(owner);
    // Önceden ayrıca arşivlenmiş asansör, cari geri alınınca arşivde kalmalı.
    const other = await owner.post('/elevators', { buildingId: building.id, name: 'Eski' });
    await owner.post(`/elevators/${other.body.id}/archive`);

    expect((await owner.post(`/customers/${customer.id}/archive`)).status).toBe(201);
    expect((await owner.get(`/elevators/${elevator.id}`)).body.archivedAt).not.toBeNull();
    expect((await owner.get('/elevators')).body.items).toHaveLength(0);
    // Arşivdeki binaya asansör eklenemez, binası arşivdeki asansör tek başına geri alınamaz.
    expect((await owner.post('/elevators', { buildingId: building.id, name: 'X' })).body.code).toBe('PARENT_ARCHIVED');
    expect((await owner.post(`/elevators/${elevator.id}/restore`)).body.code).toBe('PARENT_ARCHIVED');

    await owner.post(`/customers/${customer.id}/restore`);
    expect((await owner.get(`/elevators/${elevator.id}`)).body.archivedAt).toBeNull();
    expect((await owner.get(`/elevators/${other.body.id}`)).body.archivedAt).not.toBeNull();
    const audit = await owner.get('/audit-logs?entityType=customer');
    expect(JSON.stringify(audit.body)).toContain('customer.archive');
  });

  it('eşzamanlı düzenlemede eski sürüm reddedilir; kısmi güncelleme diğer alanları korur', async () => {
    const { customer } = await seedTree(owner);
    const a = await owner.patch(`/customers/${customer.id}`, { version: customer.version, contactName: 'Belkıs' });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ code: '2192', phone: '+905327409776', contactName: 'Belkıs' });
    const b = await owner.patch(`/customers/${customer.id}`, { version: customer.version, contactName: 'Eski' });
    expect(b.body.code).toBe('VERSION_CONFLICT');
  });

  it('teknisyen yalnızca okuyabilir; ekleme, düzenleme, arşivleme, etiket ve içe aktarma yapamaz', async () => {
    const { customer, elevator } = await seedTree(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/elevators?q=asans%C3%B6r')).status).toBe(200);
    expect((await tech.client.post('/customers', { name: 'X' })).status).toBe(403);
    expect((await tech.client.patch(`/customers/${customer.id}`, { version: 1, name: 'X' })).status).toBe(403);
    expect((await tech.client.post(`/elevators/${elevator.id}/archive`)).status).toBe(403);
    expect((await tech.client.post('/elevators/labels', { ids: [elevator.id] })).status).toBe(403);
    expect((await tech.client.post('/import/registry/preview')).status).toBe(403);
  });

  it('saha-05: cari listesinde bakiye yalnız cari hesabını görebilen role döner (teknisyen görmez)', async () => {
    const { customer } = await seedTree(owner);
    const d = await owner.post('/account/entries', { customerId: customer.id, direction: 'DEBIT', amount: '1250.50', vatRate: '0', description: 'Deneme', reason: 'Liste bakiyesi testi' });
    expect(d.status).toBe(201);
    const row = (await owner.get('/customers')).body.items.find((c: { id: string }) => c.id === customer.id);
    expect(row.balance).toBe('1250.50');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    await owner.patch(`/elevators/${(await owner.get('/elevators')).body.items[0].id}`, { version: 1, maintenanceTechnicianId: tech.id });
    const seen = (await tech.client.get('/customers?q=tofas')).body.items as Record<string, unknown>[];
    expect(seen.length).toBe(1);
    expect(seen[0]).not.toHaveProperty('balance');
  });

  it('saha-04: cari ve asansör listesi sütuna göre sıralanır; sayfalama sırayı bozmaz; bilinmeyen anahtar varsayılan sıra', async () => {
    const mk = async (name: string, elevators: number, contactName?: string) => {
      const c = (await owner.post('/customers', { name, contactName })).body;
      const b = (await owner.post('/buildings', { customerId: c.id, name: `${name} Bina`, region: name.slice(0, 1) })).body;
      for (let i = 0; i < elevators; i++) expect((await owner.post('/elevators', { buildingId: b.id, name: `${name} ${i + 1}` })).status).toBe(201);
      return c as { id: string };
    };
    const a = await mk('Ada Sitesi', 1, 'Zeki');
    const b = await mk('Bahar Sitesi', 3, 'Ali');
    const c = await mk('Ceylan Sitesi', 2);
    const names = async (url: string) => ((await owner.get(url)).body.items as { name: string }[]).map((x) => x.name);
    expect(await names('/customers')).toEqual(['Ada Sitesi', 'Bahar Sitesi', 'Ceylan Sitesi']);
    expect(await names('/customers?sort=-name')).toEqual(['Ceylan Sitesi', 'Bahar Sitesi', 'Ada Sitesi']);
    expect(await names('/customers?sort=contact')).toEqual(['Bahar Sitesi', 'Ada Sitesi', 'Ceylan Sitesi']);
    expect(await names('/customers?sort=-elevators')).toEqual(['Bahar Sitesi', 'Ceylan Sitesi', 'Ada Sitesi']);
    expect(await names('/customers?sort=bilinmeyen')).toEqual(['Ada Sitesi', 'Bahar Sitesi', 'Ceylan Sitesi']);
    // Sayfalama: en çok asansörlüden başlayarak birer birer.
    const p1 = (await owner.get('/customers?sort=-elevators&limit=1')).body;
    expect(p1.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
    const p2 = (await owner.get(`/customers?sort=-elevators&limit=1&cursor=${p1.nextCursor}`)).body;
    expect(p2.items.map((x: { id: string }) => x.id)).toEqual([c.id]);
    const p3 = (await owner.get(`/customers?sort=-elevators&limit=1&cursor=${p2.nextCursor}`)).body;
    expect(p3.items.map((x: { id: string }) => x.id)).toEqual([a.id]);
    expect(p3.nextCursor).toBeNull();
    // Asansörler: ada göre azalan; bölgeye göre artan.
    expect((await names('/elevators?sort=-name'))[0]).toBe('Ceylan Sitesi 2');
    expect((await names('/elevators?sort=region')).at(-1)).toMatch(/^Ceylan/);
    expect((await owner.get('/customers?sort=name;drop')).status).toBe(422);
  });

  it('bakım teknisyeni atanır; başka firmanın personeli atanamaz', async () => {
    const { building } = await seedTree(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const ok = await owner.post('/elevators', { buildingId: building.id, name: 'A', maintenanceTechnicianId: tech.id });
    expect(ok.body.maintenanceTechnician).toMatchObject({ id: tech.id, lastName: 'Teknisyen' });
    expect((await owner.get(`/elevators?technicianId=${tech.id}`)).body.items).toHaveLength(1);
    const staff = await owner.get('/elevators/staff-options');
    expect(staff.body.map((u: { id: string }) => u.id)).toContain(tech.id);
    // 33. tur: sahadaki personel (arıza üstlenebilen) işaretlenir; arıza atama listesi önce bunları gösterir.
    expect(staff.body.find((u: { id: string }) => u.id === tech.id)).toMatchObject({ field: true });

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const otherMe = await other.get('/me');
    const bad = await owner.post('/elevators', { buildingId: building.id, name: 'B', faultTechnicianId: otherMe.body.user?.id ?? otherMe.body.id });
    expect(bad.body.code).toBe('TECHNICIAN_NOT_FOUND');
  });

  it('urun-17: kurtarma eğitimi kaydı — durum, bir yıl sonrası için görev, silme; teknisyen yazamaz, kapsam dışı bina ve başka firma 404', async () => {
    const { building, customer } = await seedTree(owner);
    const url = `/buildings/${building.id}/rescue-trainings`;
    expect((await owner.get(url)).body).toMatchObject({ state: 'NONE', lastTrainedOn: null, items: [] });
    const today = istanbulDate();
    // Gelecek tarih ve eksik alan reddedilir
    expect((await owner.post(url, { trainedOn: addDays(today, 1), trainerName: 'Ali Usta', traineeName: 'Hasan Görevli' })).body.code).toBe('RESCUE_TRAINING_FUTURE');
    expect((await owner.post(url, { trainedOn: today, trainerName: '', traineeName: 'Hasan Görevli' })).status).toBe(422);

    const saved = await owner.post(url, { trainedOn: today, trainerName: 'Ali Usta', traineeName: 'Hasan Görevli', traineeRole: 'Bina görevlisi' });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ state: 'VALID', lastTrainedOn: today, nextDueOn: addDays(today, 365) });
    expect(saved.body.items).toHaveLength(1);
    expect(saved.body.items[0]).toMatchObject({ trainedOn: today, trainerName: 'Ali Usta', traineeName: 'Hasan Görevli', traineeRole: 'Bina görevlisi' });
    // Hatırlatma görevi: bir yıl dolmadan 14 gün önce, kaydı girene, cariye bağlı
    const tasks = (await owner.get('/tasks?view=mine')).body.items as { id: string; title: string; dueAt: string; allDay: boolean; status: string }[];
    const task = tasks.find((x) => x.title.includes('Kurtarma eğitimi'));
    expect(task).toMatchObject({ title: 'Kurtarma eğitimi yenilenecek: Pres Birimi', allDay: true, status: 'OPEN' });
    expect(istanbulDate(new Date(task!.dueAt))).toBe(addDays(today, 351));
    // Eski tarihli kayıt: süresi dolmuş sayılmaz çünkü en yenisi geçerli; hatırlatma geçmişe düşeceği için görev açılmaz
    const old = await owner.post(url, { trainedOn: addDays(today, -400), trainerName: 'Ali Usta', traineeName: 'Eski Görevli' });
    expect(old.body.state).toBe('VALID');
    expect(old.body.items).toHaveLength(2);
    expect(((await owner.get('/tasks?view=mine')).body.items as { title: string }[]).filter((x) => x.title.includes('Kurtarma eğitimi'))).toHaveLength(1);
    const audit = (await owner.get('/audit-logs?action=building.rescue_training')).body.items;
    expect(audit.length).toBeGreaterThanOrEqual(2);

    // Yetki: teknisyen yazamaz/silemez; işi olmayan binanın kaydını göremez (404). Ofis yazar.
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.post(url, { trainedOn: today, trainerName: 'X', traineeName: 'Y' })).status).toBe(403);
    expect((await tech.client.post(`${url}/${saved.body.items[0].id}/delete`)).status).toBe(403);
    expect((await tech.client.get(url)).status).toBe(404);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(url)).status).toBe(404);
    expect((await other.post(url, { trainedOn: today, trainerName: 'X', traineeName: 'Y' })).status).toBe(404);

    // Silme: yeni kayıt gidince durum eski kayda göre "süresi doldu"; açık görev iptal olur
    const removed = await owner.post(`${url}/${saved.body.items[0].id}/delete`);
    expect(removed.status).toBe(201);
    expect(removed.body).toMatchObject({ state: 'EXPIRED', lastTrainedOn: addDays(today, -400) });
    expect(((await owner.get('/tasks?view=mine')).body.items as { title: string; status: string }[]).filter((x) => x.title.includes('Kurtarma eğitimi') && x.status === 'OPEN')).toHaveLength(0);
    expect((await owner.post(`${url}/${saved.body.items[0].id}/delete`)).status).toBe(404);
    void customer;
  });

  it('firmalar birbirinin kayıtlarını göremez ve başka firmanın carisine bina ekleyemez', async () => {
    const { customer, elevator } = await seedTree(owner);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/customers')).body.items).toHaveLength(0);
    expect((await other.get(`/elevators/${elevator.id}`)).status).toBe(404);
    expect((await other.post(`/customers/${customer.id}/archive`)).status).toBe(404);
    const b = await other.post('/buildings', { customerId: customer.id, name: 'Sızma' });
    expect(b.body.code).toBe('CUSTOMER_NOT_FOUND');
    expect((await other.post('/elevators/labels', { ids: [elevator.id] })).body).toEqual([]);
  });

  it('QR etiketi bilgisi ve herkese açık kod sayfası yalnızca firma iletişimini döner', async () => {
    const { elevator } = await seedTree(owner);
    const labels = await owner.post('/elevators/labels', { ids: [elevator.id] });
    expect(labels.body[0]).toMatchObject({ code: 'AL-00001', name: 'Pres - Yük', building: { name: 'Pres Birimi' } });

    const anon = (await import('supertest')).default(app.getHttpServer());
    const pub = await anon.get('/api/v1/public/elevators/al-00001').set('x-tenant', 'artlift');
    expect(pub.status).toBe(200);
    expect(pub.body.code).toBe('AL-00001');
    expect(JSON.stringify(pub.body)).not.toContain('Pres');
    expect((await anon.get('/api/v1/public/elevators/AL-00001').set('x-tenant', 'baska')).status).toBe(404);
    expect((await owner.get('/elevators/by-code/al-00001')).body.id).toBe(elevator.id);
  });
});

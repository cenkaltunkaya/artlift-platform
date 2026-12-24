import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { diagnosticScanSchema, DIAGNOSTIC_CHECK_KEYS, type DiagnosticResult, type DiagnosticScan } from '@artlift/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { jobBeats, jobNeedsAlert, noteJobError, registerJob, resetJobs, trackJob } from '../src/common/job-heartbeat.js';
import { JobAlertService } from '../src/system/job-alert.service.js';
import { StaffScanService } from '../src/staff/staff-scan.service.js';
import { client, createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Sorunları tara (21.12.2026; gereksinimler "Sorunları tara", mimari 15.10). Yetki: yalnız `system.diagnose` (yetkili);
 * sunucu bölümü yalnız ana firmada. Düzeltmeler yalnız güvenli işlemler; stok/para kontrollerinde "Düzelt" yok.
 */
let app: INestApplication;
let owner: Client;
const PASS = 'Portal2026x';

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  resetJobs();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterEach(() => resetJobs());
afterAll(async () => {
  await app.close();
});

async function scan(c: Client = owner, sections?: string[]): Promise<DiagnosticScan> {
  const res = await c.post('/system/diagnostics/scan', sections ? { sections } : {});
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return diagnosticScanSchema.parse(res.body);
}
const find = (s: DiagnosticScan, key: string) => s.results.find((r) => r.key === key) as DiagnosticResult;

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await owner.post('/customers', { name: 'Yeşilvadi Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: 40.2219, longitude: 28.9667 })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Blok Yolcu 1', maintenanceTechnicianId: tech.id })).body;
  const f = (await owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' })).body;
  return { tech, c, b, e, f };
}

describe('Sorunları tara — yetki', () => {
  it('teknisyen, ofis ve müşteri tarafı uçlara erişemez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 333 33 33');
    const c = (await owner.post('/customers', { name: 'Portal Sitesi' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body;
    const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
    const phone = '0532 700 00 09';
    expect((await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: 'Yönetici', phone, password: PASS, kvkk: true })).status).toBe(201);
    const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
    await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
    const manager = client(app);
    expect((await manager.post('/auth/login', { phone, password: PASS })).status).toBe(200);

    for (const who of [tech.client, office.client, manager]) {
      expect((await who.post('/system/diagnostics/scan', {})).status).toBe(403);
      expect((await who.post('/system/diagnostics/fix/preview', { check: 'notifications.failed' })).status).toBe(403);
      expect((await who.post('/system/diagnostics/fix', { check: 'notifications.outbox_stuck' })).status).toBe(403);
    }
    // Ofis rolünde izin yok; yetkili "Roller" ekranında görür ama hazır rollerde yalnız yetkilide.
    const me = await office.client.get('/me');
    expect(me.body.permissions).not.toContain('system.diagnose');
  });

  it('başka firmanın yetkilisi kendi firmasını tarar ama sunucu bölümünü görmez', async () => {
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const s = await scan(other);
    expect(s.serverAllowed).toBe(false);
    expect(s.sections).not.toContain('server');
    expect(s.results.some((r) => r.section === 'server')).toBe(false);
    // İstese de sunucu bölümü gelmez
    const only = await scan(other, ['server']);
    expect(only.results).toHaveLength(0);
  });

  it('ana firmanın yetkilisi tüm kontrolleri görür', async () => {
    const s = await scan();
    expect(s.serverAllowed).toBe(true);
    expect(s.results.map((r) => r.key)).toEqual(DIAGNOSTIC_CHECK_KEYS);
    expect(find(s, 'server.database').status).toBe('OK');
    // Testte migration klasörü ve veritabanı aynı: bekleyen yok
    expect(find(s, 'server.migrations')).toMatchObject({ status: 'OK', params: { pending: 0, failed: 0 } });
    // Testte zamanlayıcılar kapalı → "ölçülemedi"
    expect(find(s, 'server.jobs')).toMatchObject({ status: 'SKIPPED', params: { reason: 'NO_JOBS' } });
    expect(find(s, 'server.sms_provider').status).toBe('WARN');
    for (const k of ['faults.archived_assignee', 'stock.balance_mismatch', 'finance.payment_entry', 'notifications.outbox_stuck', 'users.orphan_sessions']) expect(find(s, k).status).toBe('OK');
  });

  it('seçilen bölüm taranır; aynı anda ikinci tarama 409', async () => {
    const s = await scan(owner, ['stock']);
    expect(s.results.map((r) => r.key)).toEqual(['stock.balance_mismatch', 'stock.negative']);
    const [a, b] = await Promise.all([owner.post('/system/diagnostics/scan', {}), owner.post('/system/diagnostics/scan', {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.code).toBe('DIAGNOSTICS_BUSY');
  });
});

describe('Sorunları tara — kontroller ve düzeltmeler', () => {
  it('arşivlenen teknisyen: açık arıza ve asansör kartı Sorun; açık oturumları Düzelt ile kapanır', async () => {
    const { tech, e, f } = await setup();
    await sql(`UPDATE fault SET assignee_id = $1, status = 'ASSIGNED' WHERE id = $2`, [tech.id, f.id]);
    // Arşiv düğmesi oturumları zaten kapatır; burada eski bir hatayı taklit etmek için yalnız kişi satırı arşivlenir.
    await sql(`UPDATE app_user SET archived_at = now(), status = 'INACTIVE' WHERE id = $1`, [tech.id]);

    const s = await scan();
    const assignee = find(s, 'faults.archived_assignee');
    expect(assignee).toMatchObject({ status: 'ERROR', count: 1, fixable: false });
    expect(assignee.items[0]).toMatchObject({ id: f.id, href: `/faults/${f.id}`, sub: 'Test Teknisyen' });
    expect(find(s, 'maintenance.archived_technician')).toMatchObject({ status: 'ERROR', count: 1 });
    expect(find(s, 'maintenance.archived_technician').items[0]!.href).toBe(`/elevators/${e.id}`);

    const orphan = find(s, 'users.orphan_sessions');
    expect(orphan).toMatchObject({ status: 'WARN', fixable: true });
    const p = await owner.post('/system/diagnostics/fix/preview', { check: 'users.orphan_sessions' });
    expect(p.status).toBe(200);
    expect(p.body.count).toBeGreaterThan(0);
    // Kayıt seçilen düzeltme kayıtsız çağrılamaz
    expect((await owner.post('/system/diagnostics/fix', { check: 'users.orphan_sessions' })).status).toBe(400);
    const ids = (p.body.items as { id: string }[]).map((i) => i.id);
    const fix = await owner.post('/system/diagnostics/fix', { check: 'users.orphan_sessions', ids });
    expect(fix.status).toBe(200);
    expect(fix.body).toEqual({ check: 'users.orphan_sessions', done: ids.length });
    const open = await sql(`SELECT count(*)::int AS n FROM session WHERE user_id = $1 AND revoked_at IS NULL`, [tech.id]);
    expect(open[0]!.n).toBe(0);
    const audit = await sql<{ after: { check: string; done: number } }>(`SELECT after FROM audit_log WHERE action = 'system.diagnostic_fix'`);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ check: 'users.orphan_sessions', done: ids.length });
    expect(find(await scan(owner, ['users']), 'users.orphan_sessions').status).toBe('OK');
  });

  it('stok bakiyesi hareketlerle uyuşmazsa Sorun; düzeltme düğmesi yok ve düzeltme uç noktası reddeder', async () => {
    const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE' })).body;
    const depots = (await owner.get('/depots')).body as { id: string; isDefault: boolean }[];
    const central = depots.find((d) => d.isDefault)!.id;
    expect((await owner.post('/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'A', documentNo: 'F-1', lines: [{ materialId: m.id, quantity: 5 }] })).status).toBe(201);
    expect((await owner.post('/stock/movements', { type: 'OUT', sourceDepotId: central, reason: 'Fire', lines: [{ materialId: m.id, quantity: 2 }] })).status).toBe(201);
    expect(find(await scan(owner, ['stock']), 'stock.balance_mismatch').status).toBe('OK');

    await sql(`UPDATE stock_balance SET quantity = quantity + 1 WHERE material_id = $1`, [m.id]);
    const r = find(await scan(owner, ['stock']), 'stock.balance_mismatch');
    expect(r).toMatchObject({ status: 'ERROR', count: 1, fixable: false });
    expect(r.items[0]).toMatchObject({ href: `/stock/materials/${m.id}`, params: { balance: 4, movements: 3 } });
    expect((await owner.post('/system/diagnostics/fix/preview', { check: 'stock.balance_mismatch' })).status).toBe(422);
    expect((await owner.post('/system/diagnostics/fix', { check: 'stock.balance_mismatch' })).status).toBe(422);
  });

  it('başka firmanın verisi taramaya girmez (RLS)', async () => {
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const m = (await other.post('/materials', { name: 'Başka malzeme', unit: 'PIECE' })).body;
    const depots = (await other.get('/depots')).body as { id: string; isDefault: boolean }[];
    await other.post('/stock/movements', { type: 'IN', targetDepotId: depots.find((d) => d.isDefault)!.id, supplier: 'A', documentNo: 'F', lines: [{ materialId: m.id, quantity: 1 }] });
    await sql(`UPDATE stock_balance SET quantity = 9 WHERE material_id = $1`, [m.id]);
    expect(find(await scan(owner, ['stock']), 'stock.balance_mismatch').status).toBe('OK');
    expect(find(await scan(other, ['stock']), 'stock.balance_mismatch').status).toBe('ERROR');
  });

  it('geçici hatayla gidemeyen mesaj: önizleme + Yeniden dene; yeni mesaj sıraya girer ve gönderilir', async () => {
    const [t] = await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    const [failed] = await sql<{ id: string }>(
      `INSERT INTO message (id, tenant_id, channel, kind, recipient, body, status, attempts, error, updated_at)
       VALUES (gen_random_uuid(), $1, 'SMS', 'FAULT_OPENED', '+905321234567', 'Deneme metni', 'FAILED', 4, '503 Service Unavailable', now()) RETURNING id`,
      [t!.id],
    );
    // Kalıcı hata (1 denemede reddedildi) yeniden denenmez; yalnız sayılır
    await sql(
      `INSERT INTO message (id, tenant_id, channel, kind, recipient, body, status, attempts, error, updated_at)
       VALUES (gen_random_uuid(), $1, 'SMS', 'FAULT_OPENED', '+905321234568', 'Deneme', 'FAILED', 1, '400 INVALID_NUMBER', now())`,
      [t!.id],
    );
    const r = find(await scan(owner, ['notifications']), 'notifications.failed');
    expect(r).toMatchObject({ status: 'WARN', count: 1, fixable: true, params: { permanent: 1 } });
    expect(r.items[0]!.title).not.toContain('1234567');

    const p = await owner.post('/system/diagnostics/fix/preview', { check: 'notifications.failed' });
    expect(p.body.items.map((i: { id: string }) => i.id)).toEqual([failed!.id]);
    const fix = await owner.post('/system/diagnostics/fix', { check: 'notifications.failed', ids: [failed!.id] });
    expect(fix.body).toEqual({ check: 'notifications.failed', done: 1 });
    await flush(app);
    const resent = await sql<{ status: string }>(`SELECT status FROM message WHERE resend_of_id = $1`, [failed!.id]);
    expect(resent).toHaveLength(1);
    expect(['SENT', 'DELIVERED']).toContain(resent[0]!.status);
    expect(sms(app).outbox.some((m) => m.text === 'Deneme metni')).toBe(true);
    // İkinci kez yeniden gönderilmez
    expect(find(await scan(owner, ['notifications']), 'notifications.failed').count).toBe(0);
    expect((await owner.post('/system/diagnostics/fix', { check: 'notifications.failed', ids: [failed!.id] })).body.done).toBe(0);
  });

  it('takılı kalan giden kutusu: Sorun; Düzelt işçiyi çalıştırır', async () => {
    const [t] = await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    await sql(
      `INSERT INTO message (id, tenant_id, channel, kind, recipient, body, status, next_attempt_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'SMS', 'FAULT_OPENED', '+905321234569', 'Bekleyen', 'QUEUED', now() - interval '1 hour', now())`,
      [t!.id],
    );
    const r = find(await scan(owner, ['notifications']), 'notifications.outbox_stuck');
    expect(r).toMatchObject({ status: 'ERROR', count: 1, fixable: true });
    expect((await owner.post('/system/diagnostics/fix', { check: 'notifications.outbox_stuck' })).body.done).toBe(1);
    await flush(app);
    expect(find(await scan(owner, ['notifications']), 'notifications.outbox_stuck').status).toBe('OK');
  });

  it('günlük sözleşme taraması gecikmiş: Düzelt bu firma için çalıştırır', async () => {
    const { c } = await setup();
    const [t] = await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    const [k] = await sql<{ id: string }>(
      `INSERT INTO contract (id, tenant_id, number, customer_id, status, start_date, end_date, auto_renew, updated_at)
       VALUES (gen_random_uuid(), $1, 'SZ-2025-0099', $2, 'ACTIVE', '2025-01-01', '2025-12-31', false, now()) RETURNING id`,
      [t!.id, c.id],
    );
    const r = find(await scan(owner, ['maintenance']), 'maintenance.contract_scan_late');
    expect(r).toMatchObject({ status: 'ERROR', count: 1, fixable: true });
    expect(r.items[0]).toMatchObject({ id: k!.id, params: { endDate: '2025-12-31' } });
    expect((await owner.post('/system/diagnostics/fix', { check: 'maintenance.contract_scan_late' })).body).toEqual({ check: 'maintenance.contract_scan_late', done: 1 });
    const [after] = await sql<{ status: string }>(`SELECT status FROM contract WHERE id = $1`, [k!.id]);
    expect(after!.status).toBe('EXPIRED');
    expect(find(await scan(owner, ['maintenance']), 'maintenance.contract_scan_late').status).toBe('OK');
  });

  it('düzeltme için o bölümün izni de gerekir; başka firmanın yetkilisi sunucuyla ilgili olmayan düzeltmeyi kendi firmasında yapar', async () => {
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post('/system/diagnostics/fix', { check: 'notifications.outbox_stuck' })).status).toBe(200);
    expect((await owner.post('/system/diagnostics/fix', { check: 'server.disk' })).status).toBe(422);
  });

  it('zamanlanmış iş gecikirse Sorun, son çalışması hata verdiyse Uyarı', async () => {
    registerJob('contracts', 60 * 60_000, 30_000, Date.now() - 5 * 3600_000);
    registerJob('messages', 5_000, 5_000);
    await trackJob('messages', async () => {
      throw new Error('x');
    }).catch(() => undefined);
    let j = find(await scan(owner, ['server']), 'server.jobs');
    expect(j).toMatchObject({ status: 'ERROR', count: 2 });
    expect(Object.fromEntries(j.items.map((i) => [i.id, i.sub]))).toEqual({ contracts: 'LATE', messages: 'FAILED' });
    resetJobs();
    registerJob('messages', 5_000, 5_000);
    await trackJob('messages', async () => undefined);
    j = find(await scan(owner, ['server']), 'server.jobs');
    expect(j.status).toBe('OK');
  });

  /** Denetim 24.12.2026, mimari-03: yutulan hata "başarısız" sayılır; yinelenen hata kendiliğinden bildirilir. */
  it('mimari-03: iş içinde yakalanıp yutulan hata o çalışmayı başarısız sayar', async () => {
    registerJob('staff', 60 * 60_000, 50_000);
    await trackJob('staff', async () => {
      try {
        throw new Error('firma taraması patladı');
      } catch (e) {
        noteJobError(e);
      }
    });
    const j = find(await scan(owner, ['server']), 'server.jobs');
    expect(j).toMatchObject({ status: 'WARN', count: 1 });
    expect(j.items[0]).toMatchObject({ id: 'staff', sub: 'FAILED' });
    // İş dışında çağrılırsa hiçbir işe dokunmaz.
    noteJobError(new Error('dışarıda'));
    await trackJob('staff', async () => undefined);
    expect(find(await scan(owner, ['server']), 'server.jobs').status).toBe('OK');
  });

  it('mimari-03: personel taramasında bir adım hata verirse kalan adımlar çalışır ve iş başarısız görünür', async () => {
    const staff = app.get(StaffScanService);
    const leave = staff['leave'] as { accrue: (t: string, now: Date) => Promise<number> };
    const original = leave.accrue;
    let later = 0;
    const attendance = staff['attendance'] as { autoClose: (t: string, now: Date) => Promise<number> };
    const originalClose = attendance.autoClose;
    leave.accrue = async () => {
      throw new Error('hak yazımı patladı');
    };
    attendance.autoClose = async (t, now) => {
      later++;
      return originalClose.call(attendance, t, now);
    };
    try {
      registerJob('staff', 60 * 60_000, 50_000);
      await trackJob('staff', () => staff.scan(new Date('2026-12-18T09:00:00Z')));
    } finally {
      leave.accrue = original;
      attendance.autoClose = originalClose;
    }
    expect(later).toBeGreaterThan(0);
    expect(jobBeats().find((b) => b.name === 'staff')).toMatchObject({ lastOk: false, consecutiveFailures: 1 });
  });

  it('mimari-03: iş üst üste hata verince ya da gecikince Sorunları tara izinlisine günde bir kez zil; tek hatada ve gece gitmez', async () => {
    const alerts = app.get(JobAlertService);
    const day = new Date('2026-12-18T07:30:00Z'); // 10:30 Türkiye
    const fail = () =>
      trackJob('messages', async () => {
        throw new Error('x');
      }).catch(() => undefined);
    registerJob('messages', 5_000, 5_000);
    await fail();
    await fail();
    expect(await alerts.check(new Date())).toEqual([]);
    await fail();
    const notif = () => sql<{ user_id: string; data: { job: string } }>(`SELECT user_id, data FROM notification WHERE type = 'system.job_failed'`);
    // Gece rahatsız edilmez.
    expect(await alerts.check(new Date('2026-12-17T23:30:00Z'))).toEqual([]);
    expect(await alerts.check(day)).toEqual([{ job: 'messages', health: 'FAILED' }]);
    expect(await alerts.check(day)).toEqual([]);
    const rows = await notif();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data.job).toBe('messages');
    const [o] = await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = $1`, [OWNER.phone]);
    expect(rows[0]!.user_id).toBe(o!.id);
    // Geciken iş (hiç çalışmadı): kayıt 5 saat önce, gündüz saatinde denetlenir.
    resetJobs();
    registerJob('contracts', 60 * 60_000, 30_000, day.getTime() - 5 * 3600_000);
    expect(await alerts.check(day)).toEqual([{ job: 'contracts', health: 'LATE' }]);
    expect(await alerts.check(new Date('2026-12-17T23:30:00Z'))).toEqual([]);
    // Başarıya dönünce sayaç sıfırlanır.
    resetJobs();
    registerJob('messages', 5_000, 5_000);
    await fail();
    await fail();
    await trackJob('messages', async () => undefined);
    await fail();
    expect(jobBeats()[0]).toMatchObject({ consecutiveFailures: 1 });
    expect(jobNeedsAlert(jobBeats()[0]!)).toBeNull();
  });

  it('yetkilide iki adımlı doğrulama kapalıysa uyarı; eski uygulama sürümü listelenir', async () => {
    const s = await scan(owner, ['users']);
    const tfa = find(s, 'users.owner_2fa');
    expect(tfa.status).toBe('WARN');
    expect(tfa.items[0]!.href).toBe('/profile');
    const [t] = await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`);
    const [u] = await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = $1`, [OWNER.phone]);
    await sql(
      `INSERT INTO mobile_device (id, tenant_id, user_id, installation_id, platform, app_version, last_seen_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, gen_random_uuid(), 'ios', '1.0.0', now(), now())`,
      [t!.id, u!.id],
    ).catch(async (e) => {
      throw new Error(`mobile_device: ${(e as Error).message}`);
    });
    const v = find(await scan(owner, ['users']), 'users.app_versions');
    expect(v).toMatchObject({ status: 'WARN', count: 1, params: { min: '1.2.0' } });
    expect(v.items[0]!.params).toEqual({ version: '1.0.0' });
  });
});

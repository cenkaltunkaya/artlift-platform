import type { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { generateSync } from 'otplib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BackupMonitorService } from '../src/system/backup-monitor.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sentSms, sms, startApp, STRONG, type Client } from './helpers.js';

/**
 * Aşama 15 — yedekler ve tek tuşla geri dönüş (mimari 15.3–15.4). Sunucudaki betiklerin durum dosyaları testte elle
 * yazılır; API'nin bıraktığı istek dosyası betiğin denetlediği imzayla doğrulanır.
 */
const STATE = process.env.BACKUP_STATE_DIR!;
const REQ = process.env.BACKUP_REQUEST_DIR!;
const SECRET = process.env.BACKUP_REQUEST_SECRET!;
const NIGHT = 'artlift-20261217-023000-gece';
const OLDER = 'artlift-20261216-023000-gece';
const BAD = 'artlift-20261217-223000-yayin';

let app: INestApplication;
let owner: Client;

function writeState(opts: { lastSuccess?: string | null; lastOk?: boolean; disk?: number } = {}) {
  rmSync(STATE, { recursive: true, force: true });
  rmSync(REQ, { recursive: true, force: true });
  mkdirSync(join(STATE, 'sonuclar'), { recursive: true });
  const yedekler = [
    { ad: OLDER, tur: 'gece', olusturma: '2026-12-16T02:30:00+03:00', boyut: 52_428_800, dogrulandi: true },
    { ad: NIGHT, tur: 'gece', olusturma: '2026-12-17T02:30:00+03:00', boyut: 73_400_320, dogrulandi: true },
    { ad: BAD, tur: 'yayin', olusturma: '2026-12-17T22:30:00+03:00', boyut: 73_400_320, dogrulandi: false },
    { ad: '../../etc/passwd', tur: 'gece', olusturma: '2026-12-17T02:30:00+03:00', boyut: 1, dogrulandi: true },
  ];
  writeFileSync(join(STATE, 'yedekler.json'), JSON.stringify({ guncelleme: new Date().toISOString(), disk: { yuzde: opts.disk ?? 41 }, yedekler }));
  const last = opts.lastSuccess === undefined ? new Date(Date.now() - 3600_000).toISOString() : opts.lastSuccess;
  writeFileSync(join(STATE, 'son-yedek.json'), JSON.stringify({ sonDeneme: last, sonDenemeBasarili: opts.lastOk ?? true, sonBasari: last, disk: opts.disk ?? 41 }));
}

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  writeState();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  rmSync(STATE, { recursive: true, force: true });
  rmSync(REQ, { recursive: true, force: true });
  await app.close();
});

describe('Yedekler — yetki', () => {
  it('teknisyen ve ofis personeli sayfayı ve uçları göremez (403); menü izni yok', async () => {
    for (const [role, phone] of [
      ['Teknisyen', '+905301110001'],
      ['Ofis Personeli', '+905301110002'],
    ] as const) {
      const { client: c } = await createStaff(app, owner, role, phone);
      expect((await c.get('/system/backups')).status).toBe(403);
      expect((await c.get('/system/backups/restore/status')).status).toBe(403);
      expect((await c.post('/system/backups/restore/prepare', { backupId: NIGHT })).status).toBe(403);
      expect((await c.post('/system/backups/restore', { backupId: NIGHT, token: 'x'.repeat(43), password: STRONG })).status).toBe(403);
      expect((await c.get('/me')).body.permissions).not.toContain('system.backup');
    }
    expect(existsSync(REQ) ? readdirSync(REQ) : []).toEqual([]);
  });

  it('başka firmanın sahibi göremez (yedek tüm sunucuyu kapsar); ana firmanın sahibi görür', async () => {
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/system/backups')).status).toBe(403);
    expect((await other.post('/system/backups/restore/prepare', { backupId: NIGHT })).status).toBe(403);
    const me = (await other.get('/me')).body;
    expect(me.isOwner).toBe(true);
    expect(me.permissions).not.toContain('system.backup');
    expect((await owner.get('/me')).body.permissions).toContain('system.backup');
    expect((await owner.get('/system/backups')).status).toBe(200);
  });
});

describe('Yedekler — liste', () => {
  it('liste yeniden eskiye; geçersiz ad atlanır; "dün gece" en yeni doğrulanmış gece yedeği', async () => {
    const r = await owner.get('/system/backups');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ installed: true, restoreEnabled: true, stale: false, diskPercent: 41, latestNightlyId: NIGHT, restore: null });
    expect(r.body.backups.map((b: { id: string }) => b.id)).toEqual([BAD, NIGHT, OLDER]);
    expect(r.body.backups[0]).toMatchObject({ kind: 'yayin', verified: false, size: 73_400_320 });
  });

  it('yedek sistemi kurulu değilse boş ve geri dönüş kapalı', async () => {
    rmSync(STATE, { recursive: true, force: true });
    const r = await owner.get('/system/backups');
    expect(r.body).toMatchObject({ installed: false, restoreEnabled: false, stale: false, backups: [] });
    expect((await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body.code).toBe('BACKUP_NOT_CONFIGURED');
  });
});

describe('Yedekler — geri dönüş isteği', () => {
  it('doğrulanmamış veya olmayan yedeğe belirteç verilmez; geçersiz ad doğrulamadan geçmez', async () => {
    expect((await owner.post('/system/backups/restore/prepare', { backupId: BAD })).body.code).toBe('BACKUP_NOT_VERIFIED');
    const missing = await owner.post('/system/backups/restore/prepare', { backupId: 'artlift-20200101-000000-gece' });
    expect(missing.status).toBe(404);
    expect((await owner.post('/system/backups/restore/prepare', { backupId: '../yedekler' })).status).toBe(422);
  });

  it('yanlış şifre reddedilir ve belirteç tükenir; başka oturumun belirteci geçmez', async () => {
    const p1 = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    expect(p1.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    const wrong = await owner.post('/system/backups/restore', { backupId: NIGHT, token: p1.token, password: 'Yanlis123' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.fields.password).toBe('errors.wrong_password');
    const again = await owner.post('/system/backups/restore', { backupId: NIGHT, token: p1.token, password: STRONG });
    expect(again.body.code).toBe('RESTORE_TOKEN_INVALID');

    // Aynı kişinin başka oturumu (ör. sahte sayfa başka sekmede) bu belirteci kullanamaz.
    const p2 = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    const second = await loginAs(app, OWNER.phone, STRONG);
    expect((await second.post('/system/backups/restore', { backupId: NIGHT, token: p2.token, password: STRONG })).body.code).toBe('RESTORE_TOKEN_INVALID');
    // Belirteç başka bir yedek için de kullanılamaz.
    const p3 = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    expect((await owner.post('/system/backups/restore', { backupId: OLDER, token: p3.token, password: STRONG })).body.code).toBe('RESTORE_TOKEN_INVALID');
    expect(existsSync(REQ) ? readdirSync(REQ) : []).toEqual([]);
  });

  it('şifreyle onaylanan istek imzalı dosya olarak bırakılır, işlem geçmişine yazılır; ikinci dönüş beklenir', async () => {
    const p = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    const r = await owner.post('/system/backups/restore', { backupId: NIGHT, token: p.token, password: STRONG });
    expect(r.status).toBe(202);
    const files = readdirSync(REQ);
    expect(files).toEqual([`${r.body.requestId}.json`]);
    const req = JSON.parse(readFileSync(join(REQ, files[0]!), 'utf8'));
    expect(req).toMatchObject({ v: 1, id: r.body.requestId, backup: NIGHT, tenant: 'artlift' });
    expect(Date.parse(req.expiresAt) - Date.parse(req.createdAt)).toBe(15 * 60_000);
    // Sunucudaki istek-isle.sh ile aynı imza (v1|id|backup|tenant|userId|createdAt|expiresAt).
    const sig = createHmac('sha256', SECRET).update(`v1|${req.id}|${req.backup}|${req.tenant}|${req.userId}|${req.createdAt}|${req.expiresAt}`).digest('hex');
    expect(req.sig).toBe(sig);
    expect(Object.keys(req).sort()).toEqual(['backup', 'createdAt', 'expiresAt', 'id', 'sig', 'tenant', 'userId', 'v']);

    const audit = await sql(`SELECT action, entity_id, after FROM audit_log WHERE action = 'system.backup_restore_requested'`);
    expect(audit).toHaveLength(1);
    expect(audit[0].entity_id).toBe(r.body.requestId);
    expect(audit[0].after.backupId).toBe(NIGHT);

    expect((await owner.get('/system/backups/restore/status')).body.restore).toMatchObject({ status: 'BEKLIYOR', id: r.body.requestId });
    expect((await owner.post('/system/backups/restore/prepare', { backupId: OLDER })).body.code).toBe('RESTORE_IN_PROGRESS');
  });

  it('iki adımlı doğrulama açıksa kod zorunlu', async () => {
    const setup = await owner.post('/me/2fa/setup');
    const secret = setup.body.secret as string;
    expect((await owner.post('/me/2fa/enable', { code: generateSync({ secret }) })).status).toBe(204);
    let p = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    expect((await owner.post('/system/backups/restore', { backupId: NIGHT, token: p.token, password: STRONG })).body.code).toBe('TOTP_REQUIRED');
    p = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    expect((await owner.post('/system/backups/restore', { backupId: NIGHT, token: p.token, password: STRONG, totp: '000000' })).status).toBe(422);
    p = (await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body;
    const ok = await owner.post('/system/backups/restore', { backupId: NIGHT, token: p.token, password: STRONG, totp: generateSync({ secret }) });
    expect(ok.status).toBe(202);
  });

  it('sunucu çalışırken ilerleme gösterilir; 3 saattir ilerlemeyen dönüş engellemez', async () => {
    const write = (guncelleme: string) =>
      writeFileSync(join(STATE, 'geri-yukleme.json'), JSON.stringify({ id: '0192f000-0000-4000-8000-0000000000aa', ad: NIGHT, durum: 'CALISIYOR', adim: 'VERITABANI', yuzde: 40, baslangic: guncelleme, guncelleme }));
    write(new Date().toISOString());
    expect((await owner.get('/system/backups')).body.restore).toMatchObject({ status: 'CALISIYOR', step: 'VERITABANI', percent: 40, backupId: NIGHT });
    expect((await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).body.code).toBe('RESTORE_IN_PROGRESS');
    write(new Date(Date.now() - 4 * 3600_000).toISOString());
    expect((await owner.get('/system/backups')).body.restore).toMatchObject({ status: 'BASARISIZ', error: 'ZAMAN_ASIMI' });
    expect((await owner.post('/system/backups/restore/prepare', { backupId: NIGHT })).status).toBe(200);
  });
});

describe('Yedekler — sonuç bildirimi ve uyarılar', () => {
  const ID = '0192f000-0000-4000-8000-0000000000bb';
  const result = (over: Record<string, unknown> = {}) =>
    writeFileSync(
      join(STATE, 'sonuclar', `${(over.id as string) ?? ID}.json`),
      JSON.stringify({ id: ID, ad: NIGHT, yedekZamani: '2026-12-17T02:30:00+03:00', sebep: 'panel', sonuc: 'BASARILI', geriAlindi: false, acilYedek: 'artlift-20261218-101500-acil', baslangic: new Date().toISOString(), bitis: new Date().toISOString(), tenant: 'artlift', kullanici: null, hata: null, ...over }),
    );

  it('başarılı dönüş: işlem geçmişi + sahibe zil ve SMS, bir kez', async () => {
    const me = (await owner.get('/me')).body.user;
    result({ kullanici: me.id });
    const monitor = app.get(BackupMonitorService);
    expect(await monitor.processResults()).toBe(1);
    expect(await monitor.processResults()).toBe(0);
    const audit = await sql(`SELECT user_id, after FROM audit_log WHERE action = 'system.backup_restored' AND entity_id = $1`, [ID]);
    expect(audit).toHaveLength(1);
    expect(audit[0].user_id).toBe(me.id);
    expect(audit[0].after).toMatchObject({ backupId: NIGHT, result: 'BASARILI', emergencyBackupId: 'artlift-20261218-101500-acil' });
    const notes = await sql(`SELECT type, data FROM notification WHERE user_id = $1 AND type = 'system.backup_restored'`, [me.id]);
    expect(notes).toHaveLength(1);
    expect(notes[0].data.url).toBe('/system/backups');
    const sent = await sentSms(app);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.phone).toBe(OWNER.phone);
    expect(sent[0]!.text).toContain('17.12.2026');
    expect(sent[0]!.text).toContain('/system/backups');
  });

  it('reddedilen istek yalnız zile düşer; 6 saatten eski sonuç bildirilmez (yedeğe dönüşte geçmiş de geri gider)', async () => {
    result({ sonuc: 'REDDEDILDI', hata: 'IMZA_GECERSIZ', ad: undefined, yedekZamani: undefined });
    result({ id: '0192f000-0000-4000-8000-0000000000cc', bitis: new Date(Date.now() - 7 * 3600_000).toISOString() });
    const monitor = app.get(BackupMonitorService);
    expect(await monitor.processResults()).toBe(1);
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'system.backup_restore_rejected'`)).toHaveLength(1);
    expect(await sql(`SELECT 1 FROM audit_log WHERE entity_id = '0192f000-0000-4000-8000-0000000000cc'`)).toHaveLength(0);
    expect(await sentSms(app)).toHaveLength(0);
  });

  it('26 saattir gece yedeği yoksa gün içinde bir kez uyarı; gece uyandırmaz; disk %80 uyarısı', async () => {
    writeState({ lastSuccess: '2026-12-17T01:00:00Z', disk: 86 });
    expect((await owner.get('/system/backups')).body.stale).toBe(true);
    const monitor = app.get(BackupMonitorService);
    const night = new Date('2026-12-18T00:30:00Z'); // 03:30 Türkiye
    expect(await monitor.checkAlerts(night)).toEqual({ stale: false, disk: false });
    const day = new Date('2026-12-18T07:30:00Z'); // 10:30 Türkiye
    expect(await monitor.checkAlerts(day)).toEqual({ stale: true, disk: true });
    expect(await monitor.checkAlerts(new Date('2026-12-18T12:00:00Z'))).toEqual({ stale: false, disk: false });
    const texts = (await sentSms(app)).map((m) => m.text);
    expect(texts.some((t) => t.includes('başarılı gece yedeği yok'))).toBe(true);
    expect(texts.some((t) => t.includes('%86'))).toBe(true);
    expect(await sql(`SELECT type FROM notification WHERE type IN ('system.backup_failed', 'system.disk_full')`)).toHaveLength(2);
  });

  it('son yedek denemesi başarısızsa uyarı; yedek sistemi kurulu değilse sessiz', async () => {
    writeState({ lastOk: false });
    expect((await owner.get('/system/backups')).body.stale).toBe(true);
    rmSync(STATE, { recursive: true, force: true });
    expect(await app.get(BackupMonitorService).checkAlerts(new Date('2026-12-18T07:30:00Z'))).toEqual({ stale: false, disk: false });
  });
});

/** Denetim 24.12.2026, guvenlik-11: aylık geri yükleme denemesinin sonucu görünür; başarısızsa haber gider. */
describe('guvenlik-11: aylık geri yükleme denemesi', () => {
  const test = (ok: boolean, zaman = '2026-12-01T03:40:00+03:00') =>
    writeFileSync(join(STATE, 'son-deneme.json'), JSON.stringify({ zaman, basarili: ok, ad: NIGHT, dosyaOrnek: ok ? 25 : 0 }));

  it('deneme sonucu Yedekler sayfasının verisinde döner (hiç yapılmadıysa boş)', async () => {
    writeState();
    expect((await owner.get('/system/backups')).body.restoreTest).toBeNull();
    test(true);
    expect((await owner.get('/system/backups')).body.restoreTest).toEqual({ at: '2026-12-01T00:40:00.000Z', ok: true, backupId: NIGHT, files: 25 });
  });

  it('başarılı denemede uyarı yok; başarısızsa yedek yöneticisine bir kez zil + SMS', async () => {
    writeState();
    await sentSms(app);
    const monitor = app.get(BackupMonitorService);
    const day = new Date('2026-12-01T07:30:00Z'); // 10:30 Türkiye
    test(true);
    expect(await monitor.checkRestoreTest(day)).toBe(false);
    test(false);
    // Gece rahatsız edilmez.
    expect(await monitor.checkRestoreTest(new Date('2026-12-01T01:00:00Z'))).toBe(false);
    expect(await monitor.checkRestoreTest(day)).toBe(true);
    expect(await monitor.checkRestoreTest(new Date('2026-12-02T07:30:00Z'))).toBe(false);
    expect((await owner.get('/system/backups')).body.restoreTest).toMatchObject({ ok: false });
    const texts = (await sentSms(app)).map((m) => m.text);
    expect(texts.filter((t) => t.includes('geri yükleme denemesi başarısız'))).toHaveLength(1);
    expect(await sql(`SELECT type FROM notification WHERE type = 'system.backup_test_failed'`)).toHaveLength(1);
    // Çok eski sonuç bildirilmez.
    test(false, '2026-09-01T03:40:00+03:00');
    expect(await monitor.checkRestoreTest(day)).toBe(false);
  });
});

/** Denetim 24.12.2026, guvenlik-24: toplu temizlik, hemen önce alınmış yeni yedek olmadan başlamaz. */
describe('guvenlik-24: toplu temizlik ve yedek', () => {
  const body = { selection: { customerIds: ['01940000-0000-7000-8000-000000000001'] }, planHash: 'a'.repeat(64), password: STRONG };
  const FRESH = 'artlift-20261218-101500-elle';
  const report = (id: string, durum: string, ad: string | null = null, zaman = new Date().toISOString()) => {
    mkdirSync(join(STATE, 'on-yedek'), { recursive: true });
    writeFileSync(join(STATE, 'on-yedek', `${id}.json`), JSON.stringify({ id, durum, ad, hata: null, zaman }));
  };
  const listFresh = (dogrulandi = true) => writeFileSync(join(STATE, 'yedekler.json'), JSON.stringify({ yedekler: [{ ad: FRESH, tur: 'elle', olusturma: new Date().toISOString(), boyut: 1000, dogrulandi }] }));

  it('gece yedeği taze olsa da yeni yedek istenmeden temizlik başlamaz; şifre yanlışsa önce şifre reddedilir', async () => {
    expect((await owner.post('/system/data-cleanup/run', { ...body, password: 'Yanlis123' })).status).toBe(422);
    const r = await owner.post('/system/data-cleanup/run', body);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('CLEANUP_NEEDS_BACKUP');
  });

  it('yedek isteği imzalı dosya bırakır (geri dönüş sayılmaz); hazır olunca yedek engeli kalkar', async () => {
    expect((await owner.post('/system/data-cleanup/backup', { password: 'Yanlis123' })).status).toBe(422);
    expect(existsSync(REQ) ? readdirSync(REQ) : []).toEqual([]);
    const r = await owner.post('/system/data-cleanup/backup', { password: STRONG });
    expect(r.status).toBe(202);
    const id = r.body.requestId as string;
    const f = JSON.parse(readFileSync(join(REQ, `yedek-${id}.json`), 'utf8')) as Record<string, string>;
    expect(f).toMatchObject({ v: 1, id, backup: 'yeni-yedek', tenant: 'artlift' });
    expect(f.sig).toBe(createHmac('sha256', SECRET).update(`v1|${id}|yeni-yedek|artlift|${f.userId}|${f.createdAt}|${f.expiresAt}`).digest('hex'));
    expect((await owner.get('/system/backups/restore/status')).body.restore).toBeNull();
    expect(await sql(`SELECT 1 FROM audit_log WHERE action = 'system.backup_requested'`)).toHaveLength(1);

    const state = async () => (await owner.get(`/system/data-cleanup/backup/${id}`)).body;
    expect(await state()).toEqual({ status: 'PENDING', backupId: null });
    report(id, 'CALISIYOR');
    expect(await state()).toMatchObject({ status: 'PENDING' });
    expect((await owner.post('/system/data-cleanup/run', { ...body, backupRequestId: id })).body.code).toBe('CLEANUP_NEEDS_BACKUP');
    // "Başarılı" dense de listede doğrulanmış değilse sayılmaz; çok eskiyse de.
    report(id, 'BASARILI', FRESH);
    listFresh(false);
    expect(await state()).toMatchObject({ status: 'FAILED' });
    listFresh();
    expect(await state()).toEqual({ status: 'READY', backupId: FRESH });
    const run = await owner.post('/system/data-cleanup/run', { ...body, backupRequestId: id });
    expect(run.status).not.toBe(201);
    expect(run.body.code).not.toBe('CLEANUP_NEEDS_BACKUP');
    report(id, 'BASARILI', FRESH, new Date(Date.now() - 31 * 60_000).toISOString());
    expect((await owner.post('/system/data-cleanup/run', { ...body, backupRequestId: id })).body.code).toBe('CLEANUP_NEEDS_BACKUP');
    report(id, 'BASARISIZ');
    expect(await state()).toMatchObject({ status: 'FAILED' });
  });

  it('yetki: ofis yedek isteyemez; başka oturum başkasının isteğini göremez ve kullanamaz', async () => {
    const id = (await owner.post('/system/data-cleanup/backup', { password: STRONG })).body.requestId as string;
    report(id, 'BASARILI', FRESH);
    listFresh();
    const { client: office } = await createStaff(app, owner, 'Ofis Personeli', '+905301110002');
    expect((await office.post('/system/data-cleanup/backup', { password: STRONG })).status).toBe(403);
    expect((await office.get(`/system/data-cleanup/backup/${id}`)).status).toBe(403);
    const again = await loginAs(app, OWNER.phone, STRONG);
    expect((await again.get(`/system/data-cleanup/backup/${id}`)).status).toBe(404);
    expect((await again.post('/system/data-cleanup/run', { ...body, backupRequestId: id })).status).toBe(404);
  });

  it('yedek sistemi kurulu değilse (yerel kurulum) yedek istenmez, temizlik eskisi gibi çalışır', async () => {
    rmSync(STATE, { recursive: true, force: true });
    const r = await owner.post('/system/data-cleanup/backup', { password: STRONG });
    expect(r.body).toEqual({ requestId: null });
    expect((await owner.post('/system/data-cleanup/run', body)).body.code).not.toBe('CLEANUP_NEEDS_BACKUP');
  });
});

/** Denetim 24.12.2026, mimari-01: yedeğin sunucu dışındaki kopyası Yedekler sayfasında görünür; gönderilemezse haber gider. */
describe('mimari-01: sunucu dışı kopya', () => {
  const copy = (body: Record<string, unknown>) => writeFileSync(join(STATE, 'dis-kopya.json'), JSON.stringify(body));
  const day = new Date('2026-12-18T07:30:00Z'); // 10:30 Türkiye

  it('durum: hiç yazılmadıysa boş; hedef yoksa "yok"; kopyalandıysa son kopya zamanı; hedef adresi yanıtta yok', async () => {
    writeState();
    expect((await owner.get('/system/backups')).body.offsite).toBeNull();
    copy({ tanimli: false, guncelleme: new Date().toISOString() });
    expect((await owner.get('/system/backups')).body.offsite).toEqual({ configured: false, lastCopyAt: null, lastAttemptOk: null, stale: false });
    const at = new Date(Date.now() - 3600_000).toISOString();
    copy({ tanimli: true, sonDeneme: at, sonDenemeBasarili: true, sonBasari: at, sonAd: NIGHT, hedef: 'kisi@dis-sunucu:yedek/' });
    const res = await owner.get('/system/backups');
    expect(res.body.offsite).toEqual({ configured: true, lastCopyAt: at, lastAttemptOk: true, stale: false });
    expect(JSON.stringify(res.body)).not.toContain('dis-sunucu');
  });

  it('hedef yeni tanımlandı, henüz denenmedi: uyarı sayılmaz', async () => {
    writeState();
    copy({ tanimli: true });
    expect((await owner.get('/system/backups')).body.offsite).toEqual({ configured: true, lastCopyAt: null, lastAttemptOk: null, stale: false });
    expect(await app.get(BackupMonitorService).checkOffsite(day)).toBe(false);
  });

  it('kopya gönderilemedi ya da 50 saattir yenilenmedi: uyarı; yedek yöneticisine günde bir kez zil', async () => {
    writeState();
    const monitor = app.get(BackupMonitorService);
    copy({ tanimli: false });
    expect(await monitor.checkOffsite(day)).toBe(false);
    copy({ tanimli: true, sonDeneme: '2026-12-18T02:31:00+03:00', sonDenemeBasarili: false, sonBasari: '2026-12-17T02:31:00+03:00' });
    expect((await owner.get('/system/backups')).body.offsite).toMatchObject({ configured: true, lastAttemptOk: false, stale: true });
    // Gece rahatsız edilmez.
    expect(await monitor.checkOffsite(new Date('2026-12-18T00:30:00Z'))).toBe(false);
    expect(await monitor.checkOffsite(day)).toBe(true);
    expect(await monitor.checkOffsite(new Date('2026-12-18T09:30:00Z'))).toBe(false);
    expect(await sql(`SELECT type FROM notification WHERE type = 'system.backup_copy_failed'`)).toHaveLength(1);
    // Son deneme başarılı görünse de kopya çok eskiyse uyarı.
    copy({ tanimli: true, sonDeneme: '2026-12-10T02:31:00+03:00', sonDenemeBasarili: true, sonBasari: '2026-12-10T02:31:00+03:00' });
    expect((await owner.get('/system/backups')).body.offsite).toMatchObject({ stale: true });
  });

  it('yedek izni olmayan kişi dış kopya durumunu göremez', async () => {
    writeState();
    copy({ tanimli: true });
    const { client: c } = await createStaff(app, owner, 'Teknisyen', '+905321110099');
    expect((await c.get('/system/backups')).status).toBe(403);
  });
});

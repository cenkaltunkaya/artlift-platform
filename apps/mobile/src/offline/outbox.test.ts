import type { OutboxResponse } from '@artlift/shared';
import { describe, expect, it, vi } from 'vitest';
import { MemoryDb } from './memory-db';
import { MemoryFileStore } from './memory-files';
import { MIN_ATTEMPT_GAP_MS, Outbox, canDismiss, canHandOver, canResend, countsAsWaiting, type OutboxTransport, type ReportOutcome } from './outbox';
import { ApiOutboxTransport } from './transport';
import type { NewOutboxItem, OutboxItem } from './types';
import { json, makeApi } from '../test/fakes';

const item = (n: number, extra: Partial<NewOutboxItem> = {}): NewOutboxItem => ({
  clientId: `00000000-0000-7000-8000-00000000000${n}`,
  action: 'MAINTENANCE_COMPLETE',
  method: 'POST',
  path: `/maintenance/m${n}/complete`,
  body: { n },
  multipart: true,
  files: [{ field: 'photos', uri: `file:///p${n}.jpg`, name: `p${n}.jpg`, type: 'image/jpeg' }],
  label: `#${n}`,
  ...extra,
});

function setup(responses: Record<string, OutboxResponse | OutboxResponse[]>, report: ReportOutcome = 'OK') {
  let t = Date.parse('2026-12-17T08:00:00Z');
  const db = new MemoryDb();
  const files = new MemoryFileStore();
  const sent: string[] = [];
  const reported: OutboxItem[] = [];
  const transport: OutboxTransport = {
    send: async (i) => {
      sent.push(i.path);
      const r = responses[i.path];
      if (Array.isArray(r)) return r.shift() ?? { status: 200 };
      return r ?? { status: 200 };
    },
    reportUnprocessed: async (i) => {
      reported.push(i);
      return report;
    },
  };
  const onWipe = vi.fn(async () => {
    await db.wipe();
    await files.wipeAll();
  });
  const outbox = new Outbox({ db, files, transport, now: () => new Date(t), onWipe });
  const add = async (n: number, extra?: Partial<NewOutboxItem>) => {
    const it = item(n, extra);
    for (const f of it.files) await files.keep(it.clientId, f.uri, f.name);
    return outbox.enqueue(it);
  };
  return { db, files, outbox, sent, reported, onWipe, add, tick: (ms: number) => (t += ms) };
}

describe('gönderim kuyruğu', () => {
  it('kayıtlar oluşturma sırasıyla tek tek gönderilir, dosyalar silinir', async () => {
    const s = setup({});
    await s.add(1);
    await s.add(2);
    await s.add(3);
    const r = await s.outbox.flush();
    expect(r.sent).toBe(3);
    expect(s.sent).toEqual(['/maintenance/m1/complete', '/maintenance/m2/complete', '/maintenance/m3/complete']);
    expect(s.files.kept.size).toBe(0);
    expect((await s.outbox.pendingSummary()).count).toBe(0);
  });

  it('ağ hatasında kuyruk durur, sıra korunur ve artan aralıkla tekrar denenir', async () => {
    const s = setup({ '/maintenance/m1/complete': [{ status: null }, { status: 503 }, { status: 200 }] });
    await s.add(1);
    await s.add(2);
    let r = await s.outbox.flush();
    expect(r).toMatchObject({ sent: 0, stopped: 'RETRY' });
    expect(s.sent).toEqual(['/maintenance/m1/complete']); // 2. kayıt öndekini geçmez
    const first = (await s.outbox.list())[0]!;
    expect(first.status).toBe('PENDING');
    expect(first.attempts).toBe(1);
    expect(Date.parse(first.nextAttemptAt!) - Date.parse('2026-12-17T08:00:00Z')).toBe(30_000);

    r = await s.outbox.flush(); // süre dolmadı: denenmez
    expect(s.sent).toHaveLength(1);
    s.tick(30_000);
    r = await s.outbox.flush();
    expect(r.stopped).toBe('RETRY');
    const again = (await s.outbox.list())[0]!;
    expect(Date.parse(again.nextAttemptAt!) - Date.parse('2026-12-17T08:00:30Z')).toBe(60_000);
    s.tick(60_000);
    r = await s.outbox.flush();
    expect(r.sent).toBe(2);
  });

  it('400/403/404/409/422 kayıt işlenemedi olur, ofise iletilir ve kuyruk sıradakine geçer', async () => {
    for (const status of [400, 403, 404, 409, 410, 422, 413]) {
      const s = setup({ '/maintenance/m1/complete': { status, code: 'MAINTENANCE_NOT_IN_PROGRESS' } });
      await s.add(1);
      await s.add(2);
      const r = await s.outbox.flush();
      expect(r).toMatchObject({ sent: 1, unprocessed: 1 });
      const [a, b] = await s.outbox.list();
      expect(a).toMatchObject({ status: 'UNPROCESSED', reported: true, lastErrorStatus: status, files: [] });
      expect(b!.status).toBe('SENT');
      expect(s.reported.map((x) => x.clientId)).toEqual([a!.clientId]);
      expect(s.files.kept.size).toBe(0);
    }
  });

  it('işlenemedi kaydı çekim yokken ofise iletilemezse telefonda kalır ve sonra tekrar iletilir', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 409, code: 'X' } }, 'RETRY');
    await s.add(1);
    await s.outbox.flush();
    const a = (await s.outbox.list())[0]!;
    expect(a).toMatchObject({ status: 'UNPROCESSED', reported: false });
    expect(a.files).toHaveLength(1);
    expect(await s.outbox.dismiss(a.clientId)).toBe(false); // ofise gitmeden silinemez
    await s.outbox.flush();
    expect(s.reported).toHaveLength(1); // hemen ardından tekrar iletilmez (döngü koruması)
    s.tick(MIN_ATTEMPT_GAP_MS);
    await s.outbox.flush();
    expect(s.reported).toHaveLength(2);
  });

  it('401 SESSION_WIPE yerel veriyi siler ve kuyruğu durdurur', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 401, code: 'SESSION_WIPE' } });
    await s.add(1);
    await s.add(2);
    const r = await s.outbox.flush();
    expect(r).toMatchObject({ wiped: true, stopped: 'WIPE' });
    expect(s.onWipe).toHaveBeenCalledTimes(1);
    expect(await s.outbox.list()).toHaveLength(0);
    expect(s.files.kept.size).toBe(0);
    expect(s.sent).toHaveLength(1);
  });

  it('401 (yenileme olmadı) veriyi silmez, kayıt bekler', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 401, code: 'UNAUTHORIZED' } });
    await s.add(1);
    const r = await s.outbox.flush();
    expect(r.stopped).toBe('REFRESH');
    expect(s.onWipe).not.toHaveBeenCalled();
    expect((await s.outbox.list())[0]!.status).toBe('PENDING');
  });

  it('426 gelirse kayıt silinmez, beklenir', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 426, code: 'APP_UPDATE_REQUIRED' } });
    await s.add(1);
    expect((await s.outbox.flush()).stopped).toBe('RETRY');
    expect((await s.outbox.list())[0]!.status).toBe('PENDING');
  });

  it('yanıtı kaybolan gönderimin tekrarında "zaten tamamlandı" başarı sayılır', async () => {
    const s = setup({ '/maintenance/m1/complete': [{ status: null }, { status: 409, code: 'MAINTENANCE_ALREADY_DONE' }] });
    await s.add(1);
    await s.outbox.flush();
    s.tick(30_000);
    const r = await s.outbox.flush();
    expect(r).toMatchObject({ sent: 1, unprocessed: 0 });
  });

  it('ilk denemede "zaten tamamlandı" işlenemedi sayılır (başkası tamamlamış)', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 409, code: 'MAINTENANCE_ALREADY_DONE' } });
    await s.add(1);
    expect((await s.outbox.flush()).unprocessed).toBe(1);
  });

  it('uygulama gönderim sırasında kapandıysa "gönderiliyor" kaydı yeniden denenir', async () => {
    const s = setup({});
    const it1 = await s.add(1);
    await s.db.outboxUpdate(it1.clientId, { status: 'SENDING' });
    expect((await s.outbox.flush()).sent).toBe(1);
  });

  it('12 saat hatırlatması en eski bekleyen kayda göre', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: null } });
    await s.add(1);
    expect(await s.outbox.reminderDue()).toBe(false);
    s.tick(12 * 3_600_000);
    expect(await s.outbox.reminderDue()).toBe(true);
  });

  it('aynı anda iki gönderim turu başlatılamaz', async () => {
    const s = setup({});
    await s.add(1);
    const [a, b] = await Promise.all([s.outbox.flush(), s.outbox.flush()]);
    expect(a).toBe(b);
    expect(s.sent).toHaveLength(1);
  });
});

describe('API köprüsü', () => {
  const base = (status: number, code = 'X') => () => json(status, { code, messageKey: `errors.${code.toLowerCase()}` });

  it('çok parçalı gönderimde data alanı ve dosyalar eklenir', async () => {
    const { api, calls } = makeApi(() => json(200, { id: 'm1', number: 'BK-2026-0001' }));
    api.setAccessToken('A');
    const appended: string[] = [];
    const t = new ApiOutboxTransport(api, async (form, field, f) => {
      appended.push(`${field}:${f.name}`);
      form.append(field, new Blob(['x']), f.name);
    }, async () => 'inst');
    const o = { ...item(1), seq: 1, createdAt: '2026-12-17T08:00:00Z', attempts: 0, status: 'PENDING', nextAttemptAt: null, lastErrorStatus: null, lastErrorCode: null, ambiguous: false, reported: false, sentAt: null, refType: null, refId: null } as OutboxItem;
    expect(await t.send(o)).toEqual({ status: 200, code: null });
    expect(appended).toEqual(['photos:p1.jpg']);
    const form = calls[0]!.body as FormData;
    expect(JSON.parse(String(form.get('data')))).toEqual({ n: 1 });
  });

  it('hata kodu ve durum sınıflandırma için döner; ağ hatasında status boş', async () => {
    const { api } = makeApi(base(409, 'MAINTENANCE_NOT_IN_PROGRESS'));
    api.setAccessToken('A');
    const t = new ApiOutboxTransport(api, async () => undefined, async () => null);
    const o = { ...item(1), multipart: false, seq: 1, createdAt: '2026-12-17T08:00:00Z' } as OutboxItem;
    expect(await t.send(o)).toEqual({ status: 409, code: 'MAINTENANCE_NOT_IN_PROGRESS', messageKey: 'errors.maintenance_not_in_progress', meta: null });
    const { api: off } = makeApi(() => 'NETWORK');
    off.setAccessToken('A');
    expect(await new ApiOutboxTransport(off, async () => undefined, async () => null).send(o)).toMatchObject({ status: null, code: 'NETWORK' });
  });

  it('işlenemeyen kayıt şemaya uygun gövdeyle /field/unprocessed ucuna gider', async () => {
    const { fieldUnprocessedSchema } = await import('@artlift/shared');
    const { api, calls } = makeApi(() => json(201, { id: 'u1' }));
    api.setAccessToken('A');
    const t = new ApiOutboxTransport(api, async (form, field, f) => form.append(field, new Blob(['x']), f.name), async () => '11111111-1111-4111-8111-111111111111');
    const o = { ...item(1), seq: 1, createdAt: '2026-12-17T08:00:00.000Z', lastErrorStatus: 409, lastErrorCode: 'MAINTENANCE_NOT_IN_PROGRESS' } as OutboxItem;
    expect(await t.reportUnprocessed(o)).toBe('OK');
    expect(calls[0]!.url).toBe('https://x.test/api/v1/field/unprocessed');
    const form = calls[0]!.body as FormData;
    const data = JSON.parse(String(form.get('data')));
    expect(fieldUnprocessedSchema.safeParse(data).success).toBe(true);
    expect(form.getAll('files')).toHaveLength(1);
  });

  it('dosyalar çok büyükse (413) kayıt dosyasız iletilir, dosyalar telefonda kalır', async () => {
    let n = 0;
    const { api } = makeApi(() => (n++ === 0 ? json(413, { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.payload_too_large' }) : json(201, {})));
    api.setAccessToken('A');
    const t = new ApiOutboxTransport(api, async (form, field, f) => form.append(field, new Blob(['x']), f.name), async () => null);
    const o = { ...item(1), seq: 1, createdAt: '2026-12-17T08:00:00.000Z', lastErrorStatus: 422, lastErrorCode: 'VALIDATION' } as OutboxItem;
    expect(await t.reportUnprocessed(o)).toBe('OK_NO_FILES');
  });
});

describe('döngü koruması ve ret sebebi', () => {
  it('zorla gönderim art arda çağrılsa da aynı kayıt kısa sürede ikinci kez gönderilmez', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 503, code: 'X' } });
    await s.add(1);
    for (let i = 0; i < 50; i++) await s.outbox.flush({ force: true });
    expect(s.sent).toHaveLength(1);
    s.tick(MIN_ATTEMPT_GAP_MS - 1);
    await s.outbox.flush({ force: true });
    expect(s.sent).toHaveLength(1);
    s.tick(1);
    await s.outbox.flush({ force: true });
    expect(s.sent).toHaveLength(2);
  });

  it('sunucu reddedince kayıt bir kez gönderilir, sebep (metin anahtarı + uzaklık) saklanır ve tekrar gönderilmez (kural reddi: ofise gitmez)', async () => {
    const s = setup({
      '/maintenance/start': { status: 400, code: 'LOCATION_TOO_FAR', messageKey: 'errors.location_too_far', meta: { distance: 7300, radius: 150 } } as never,
    });
    await s.add(1, { action: 'MAINTENANCE_START', path: '/maintenance/start', multipart: false, files: [] });
    for (let i = 0; i < 20; i++) {
      await s.outbox.flush({ force: true });
      s.tick(MIN_ATTEMPT_GAP_MS);
    }
    expect(s.sent).toHaveLength(1);
    // Ar-Ge tur 6 kalanları: başlatmanın kural reddi (binaya uzak) ofise iletilmez; teknisyen sebebi görür.
    expect(s.reported).toHaveLength(0);
    const it = (await s.outbox.list())[0]!;
    expect(it).toMatchObject({
      status: 'UNPROCESSED',
      reported: false,
      ruleRejected: true,
      lastErrorCode: 'LOCATION_TOO_FAR',
      lastErrorMessageKey: 'errors.location_too_far',
      lastErrorMeta: { distance: 7300, radius: 150 },
    });
    expect(await s.outbox.get(it.clientId)).toMatchObject({ status: 'UNPROCESSED' });
  });

  it('ilk konum kaydı: bina konumu başkası tarafından kaydedilmişse (409 LOCATION_ALREADY_SET) gönderilmiş sayılır, başlatma sıradan gider', async () => {
    const s = setup({ '/field/buildings/b1/location': { status: 409, code: 'LOCATION_ALREADY_SET' } });
    await s.add(1, { action: 'OTHER', path: '/field/buildings/b1/location', multipart: false, files: [] });
    await s.add(2, { action: 'MAINTENANCE_START', path: '/maintenance/start', multipart: false, files: [] });
    await s.outbox.flush();
    expect(s.sent).toEqual(['/field/buildings/b1/location', '/maintenance/start']);
    expect(s.reported).toHaveLength(0);
    expect((await s.outbox.list()).map((i) => i.status)).toEqual(['SENT', 'SENT']);
  });

  it('ilk konum kaydı reddedilirse (doğruluk) ve ardından başlatma da düşerse ikisi de kural reddidir: ofise gitmez', async () => {
    const s = setup({
      '/field/buildings/b1/location': { status: 422, code: 'LOCATION_INACCURATE' },
      '/maintenance/start': { status: 400, code: 'BUILDING_LOCATION_REQUIRED' },
    });
    await s.add(1, { action: 'OTHER', path: '/field/buildings/b1/location', multipart: false, files: [] });
    await s.add(2, { action: 'MAINTENANCE_START', path: '/maintenance/start', multipart: false, files: [] });
    await s.outbox.flush();
    expect(s.reported).toHaveLength(0);
    expect((await s.outbox.list()).map((i) => [i.status, i.ruleRejected])).toEqual([
      ['UNPROCESSED', true],
      ['UNPROCESSED', true],
    ]);
  });

  it('Ar-Ge tur 6 kalanları: form taşımayan işlemin kural reddi ofise iletilmez, kaldırılabilir; form taşıyan ret iletilir', async () => {
    const s = setup({
      '/faults/arrive': { status: 409, code: 'ANOTHER_FAULT_IN_PROGRESS' },
      '/faults/f1/complete': { status: 409, code: 'FAULT_NOT_IN_PROGRESS' },
      '/faults/f2/depart': { status: 409, code: 'SOMETHING_NEW' },
    });
    await s.add(1, { action: 'FAULT_ARRIVE', path: '/faults/arrive', multipart: false, files: [] });
    await s.add(2, { action: 'FAULT_COMPLETE', path: '/faults/f1/complete' });
    await s.add(3, { action: 'OTHER', path: '/faults/f2/depart', multipart: false, files: [] });
    const r = await s.outbox.flush();
    expect(r.unprocessed).toBe(3);
    // Yalnız form taşıyan kayıt ve bilinmeyen kod ofise gider.
    expect(s.reported.map((x) => x.path)).toEqual(['/faults/f1/complete', '/faults/f2/depart']);
    const rows = await s.outbox.list();
    const arrive = rows.find((x) => x.path === '/faults/arrive')!;
    expect(arrive).toMatchObject({ status: 'UNPROCESSED', ruleRejected: true, reported: false, lastErrorCode: 'ANOTHER_FAULT_IN_PROGRESS' });
    // Sonraki turda da iletilmeye çalışılmaz.
    s.tick(60_000);
    await s.outbox.flush();
    expect(s.reported).toHaveLength(2);
    // Teknisyen kaldırabilir (ofise iletilmemiş olsa da).
    expect(await s.outbox.dismiss(arrive.clientId)).toBe(true);
  });
});

describe('tek kaydı yeniden gönder (24.12.2026, Bekleyen işlemler)', () => {
  const M = (n: number) => `/maintenance/m${n}/complete`;

  it('bekleyen kayıt: bekleme süresi yok sayılır, hemen gönderilir; aynı tekil kimlik, tek satır', async () => {
    const s = setup({ [M(1)]: [{ status: null }, { status: 200 }] });
    const a = await s.add(1);
    await s.outbox.flush(); // çekim yok: 30 sn sonra denenecek
    s.tick(MIN_ATTEMPT_GAP_MS);
    expect((await s.outbox.flush()).stopped).toBe('RETRY'); // kendiliğinden tur: süre dolmadı, denenmez
    expect(s.sent).toHaveLength(1);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('SENT');
    expect(r.sent).toBe(1);
    const rows = await s.outbox.list();
    expect(rows).toHaveLength(1); // çift kayıt yok
    expect(rows[0]).toMatchObject({ clientId: a.clientId, seq: a.seq, status: 'SENT', attempts: 2 });
  });

  it('sıra bozulmaz: öndeki bekleyen kayıtlar da birlikte gider', async () => {
    const s = setup({ [M(1)]: [{ status: 503 }, { status: 200 }] });
    await s.add(1);
    const b = await s.add(2);
    await s.add(3);
    await s.outbox.flush();
    s.tick(MIN_ATTEMPT_GAP_MS);
    const r = await s.outbox.resend(b.clientId);
    expect(r.kind).toBe('SENT');
    expect(s.sent).toEqual([M(1), M(1), M(2), M(3)]);
  });

  it('öndeki kayıt gidemezse bu kayıt atlayıp gitmez; hangi kaydın beklettiği söylenir', async () => {
    const s = setup({ [M(1)]: { status: null } });
    const a = await s.add(1);
    const b = await s.add(2);
    await s.outbox.flush();
    s.tick(MIN_ATTEMPT_GAP_MS);
    const r = await s.outbox.resend(b.clientId);
    expect(r.kind).toBe('BLOCKED');
    expect(r.blockedBy?.clientId).toBe(a.clientId);
    expect(s.sent).toEqual([M(1), M(1)]); // 2. kayıt hiç gönderilmedi
    expect((await s.outbox.get(b.clientId))!.status).toBe('PENDING');
  });

  it('sunucuya ulaşılamazsa kayıt bekliyor kalır (silinmez), sonra kendiliğinden gider', async () => {
    const s = setup({ [M(1)]: [{ status: null }, { status: null }, { status: 200 }] });
    const a = await s.add(1);
    await s.outbox.flush();
    s.tick(MIN_ATTEMPT_GAP_MS);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('WAITING');
    expect(r.item).toMatchObject({ status: 'PENDING', attempts: 2 });
    expect(r.item!.files).toHaveLength(1);
    expect(await s.outbox.nextAttemptInMs()).toBe(60_000);
    s.tick(60_000);
    expect((await s.outbox.flush()).sent).toBe(1);
  });

  it('art arda dokunma: birkaç saniye içinde ikinci istek gitmez', async () => {
    const s = setup({ [M(1)]: { status: null } });
    const a = await s.add(1);
    await s.outbox.flush();
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('TOO_SOON');
    expect(s.sent).toHaveLength(1);
  });

  it('işlenemedi (kural reddi) yeniden denenir: aynı kimlik ve sırayla beklemeye alınır, gider; ofise iletilmez', async () => {
    const s = setup({ '/maintenance/start': [{ status: 409, code: 'LOCATION_TOO_FAR' }, { status: 200 }] });
    const a = await s.add(1, { action: 'MAINTENANCE_START', path: '/maintenance/start', multipart: false, files: [] });
    const b = await s.add(2);
    await s.outbox.flush();
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'UNPROCESSED', ruleRejected: true, reported: false });
    expect(canResend((await s.outbox.get(a.clientId))!)).toBe(true);
    s.tick(60_000); // teknisyen binaya yaklaştı
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('SENT');
    const rows = await s.outbox.list();
    expect(rows.map((x) => [x.clientId, x.seq, x.status])).toEqual([
      [a.clientId, a.seq, 'SENT'],
      [b.clientId, b.seq, 'SENT'],
    ]); // yeni satır açılmadı
    expect(s.sent.filter((p) => p === '/maintenance/start')).toHaveLength(2);
    expect(s.reported).toHaveLength(0);
  });

  it('işlenemedi yeniden denenince yine reddedilirse işlenemedi kalır ve sebep güncellenir', async () => {
    const s = setup({ '/maintenance/start': [{ status: 409, code: 'LOCATION_TOO_FAR' }, { status: 409, code: 'QR_REQUIRED' }] });
    const a = await s.add(1, { action: 'MAINTENANCE_START', path: '/maintenance/start', multipart: false, files: [] });
    await s.outbox.flush();
    s.tick(60_000);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('UNPROCESSED');
    expect(r.item).toMatchObject({ status: 'UNPROCESSED', ruleRejected: true, lastErrorCode: 'QR_REQUIRED', attempts: 2 });
    expect(await s.outbox.list()).toHaveLength(1);
  });

  it('işlenemedi kaydı ofise henüz iletilememişse yeniden denenebilir; dosyaları durur ve giderse ofise iletilmez', async () => {
    const s = setup({ [M(1)]: [{ status: 409, code: 'X' }, { status: 200 }] }, 'RETRY');
    const a = await s.add(1);
    await s.outbox.flush();
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'UNPROCESSED', reported: false });
    s.tick(60_000);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('SENT');
    s.tick(60_000);
    await s.outbox.flush();
    expect(s.reported).toHaveLength(1); // yalnız ilk (başarısız) iletme denemesi; gönderilen kayıt ofise "işlenemedi" düşmez
  });

  it('ofise iletilmiş işlenemedi kaydı yeniden gönderilmez (ofis bağlar; çift kayıt olmasın)', async () => {
    const s = setup({ [M(1)]: { status: 409, code: 'X' } });
    const a = await s.add(1);
    await s.outbox.flush();
    const row = (await s.outbox.get(a.clientId))!;
    expect(row).toMatchObject({ status: 'UNPROCESSED', reported: true });
    expect(canResend(row)).toBe(false);
    s.tick(60_000);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('NOT_ALLOWED');
    expect(s.sent).toHaveLength(1);
    expect((await s.outbox.get(a.clientId))!.status).toBe('UNPROCESSED');
  });

  it('gönderilmiş ya da olmayan kayıt yeniden gönderilmez', async () => {
    const s = setup({});
    const a = await s.add(1);
    await s.outbox.flush();
    expect((await s.outbox.resend(a.clientId)).kind).toBe('NOT_ALLOWED');
    expect((await s.outbox.resend('yok')).kind).toBe('NOT_ALLOWED');
    expect(s.sent).toHaveLength(1);
  });

  it('süren gönderim turu varken dokunulursa tur beklenir; kayıt iki kez gönderilmez', async () => {
    const s = setup({});
    const a = await s.add(1);
    const [, r] = await Promise.all([s.outbox.flush(), s.outbox.resend(a.clientId)]);
    expect(r.kind).toBe('NOT_ALLOWED'); // tur bitti, kayıt zaten gitti
    expect(s.sent).toHaveLength(1);
  });

  it('sıradaki denemeye kalan süre: bekleyen yoksa boş, yeni kayıtta 0', async () => {
    const s = setup({});
    expect(await s.outbox.nextAttemptInMs()).toBeNull();
    await s.add(1);
    expect(await s.outbox.nextAttemptInMs()).toBe(0);
  });
});

describe('sırada takılan kayıt (24.12.2026 denetim, mobil-03)', () => {
  const HOUR = 3_600_000;

  it('öndeki kayıt 10 kez sunucu hatası alınca işlenemedi olur, ofise iletilir ve arkadaki kayıtlar gider', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 500 } });
    const a = await s.add(1);
    const b = await s.add(2);
    for (let i = 0; i < 9; i++) {
      const r = await s.outbox.flush({ force: true });
      expect(r.stopped).toBe('RETRY');
      s.tick(MIN_ATTEMPT_GAP_MS + 1);
    }
    expect((await s.outbox.get(a.clientId))?.status).toBe('PENDING');
    expect((await s.outbox.get(b.clientId))?.status).toBe('PENDING');
    const r = await s.outbox.flush({ force: true });
    expect(r).toMatchObject({ sent: 1, unprocessed: 1 });
    const stuck = await s.outbox.get(a.clientId);
    expect(stuck).toMatchObject({ status: 'UNPROCESSED', stuck: true, reported: true, lastErrorStatus: 500 });
    expect(s.reported.map((x) => x.clientId)).toEqual([a.clientId]);
    expect((await s.outbox.get(b.clientId))?.status).toBe('SENT');
  });

  it('ilk sunucu hatasından 2 saat geçtiyse (en az 3 deneme) sınır beklenmeden devredilir', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 502 } });
    const a = await s.add(1);
    await s.add(2);
    await s.outbox.flush({ force: true });
    s.tick(HOUR);
    await s.outbox.flush({ force: true });
    expect((await s.outbox.get(a.clientId))?.status).toBe('PENDING');
    s.tick(HOUR);
    const r = await s.outbox.flush({ force: true });
    expect(r).toMatchObject({ sent: 1, unprocessed: 1 });
    expect((await s.outbox.get(a.clientId))?.stuck).toBe(true);
  });

  it('çekimsizlik (ağ hatası) ve oturum beklemesi sayılmaz: kayıt ne kadar denense de ofise devredilmez', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: null }, '/maintenance/m2/complete': { status: 401 } });
    const a = await s.add(1);
    for (let i = 0; i < 15; i++) {
      await s.outbox.flush({ force: true });
      s.tick(HOUR);
    }
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'PENDING', attempts: 15 });
    expect((await s.outbox.get(a.clientId))?.serverErrors ?? 0).toBe(0);
    expect(s.reported).toHaveLength(0);
  });

  it('"Ofise ilet ve devam et": 3 sunucu hatasından sonra elle devredilir; daha önce ve çekimsiz kayıtta devredilmez', async () => {
    const s = setup({ '/maintenance/m1/complete': { status: 500 } });
    const a = await s.add(1);
    const b = await s.add(2);
    await s.outbox.flush({ force: true });
    expect(canHandOver((await s.outbox.get(a.clientId))!)).toBe(false);
    expect(await s.outbox.handOver(a.clientId)).toBe(false);
    for (let i = 0; i < 2; i++) {
      s.tick(MIN_ATTEMPT_GAP_MS + 1);
      await s.outbox.flush({ force: true });
    }
    expect(canHandOver((await s.outbox.get(a.clientId))!)).toBe(true);
    expect(await s.outbox.handOver(b.clientId)).toBe(false); // hiç hata almamış kayıt devredilmez
    s.tick(MIN_ATTEMPT_GAP_MS + 1);
    expect(await s.outbox.handOver(a.clientId)).toBe(true);
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'UNPROCESSED', stuck: true, reported: true });
    const r = await s.outbox.flush({ force: true });
    expect(r.sent).toBe(1);
  });

  it('devredilen kayıt ofise iletilemediyse (çekim gitti) "Yeniden gönder" ile aynı kimlikle yeniden denenir, sayaç sıfırlanır', async () => {
    const s = setup({ '/maintenance/m1/complete': [{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }] }, 'RETRY');
    const a = await s.add(1);
    for (let i = 0; i < 3; i++) {
      await s.outbox.flush({ force: true });
      s.tick(MIN_ATTEMPT_GAP_MS + 1);
    }
    expect(await s.outbox.handOver(a.clientId)).toBe(true);
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'UNPROCESSED', reported: false });
    s.tick(MIN_ATTEMPT_GAP_MS + 1);
    const r = await s.outbox.resend(a.clientId);
    expect(r.kind).toBe('SENT');
    expect(await s.outbox.get(a.clientId)).toMatchObject({ status: 'SENT', stuck: false, serverErrors: 0 });
  });
});

describe('ofise de iletilemeyen kayıt (24.12.2026 denetim, mobil-10)', () => {
  const rejected = { '/maintenance/m1/complete': { status: 422, code: 'VALIDATION' } };

  it('ofise iletme kalıcı hata alırsa kayıt "iletilemedi" olur: yeniden denenmez, rozetten düşer, dosyalar telefonda kalır, kaldırılabilir', async () => {
    const s = setup(rejected, 'GIVE_UP');
    const a = await s.add(1);
    await s.outbox.flush();
    const it1 = (await s.outbox.get(a.clientId))!;
    expect(it1).toMatchObject({ status: 'UNPROCESSED', reported: false, reportFailed: true, officeNotified: false });
    expect(it1.files).toHaveLength(1);
    expect(countsAsWaiting(it1)).toBe(false);
    expect(canDismiss(it1)).toBe(true);
    // Sonraki turlarda ofise iletme yeniden denenmez.
    s.tick(MIN_ATTEMPT_GAP_MS * 10);
    await s.outbox.flush({ force: true });
    await s.outbox.flush({ force: true });
    expect(s.reported).toHaveLength(1);
    expect(await s.outbox.dismiss(a.clientId)).toBe(true);
    expect(await s.outbox.get(a.clientId)).toBeNull();
  });

  it('ofise kısa uyarı düştüyse kayıtta işaretlenir', async () => {
    const s = setup(rejected, 'NOTIFIED');
    const a = await s.add(1);
    await s.outbox.flush();
    expect(await s.outbox.get(a.clientId)).toMatchObject({ reportFailed: true, officeNotified: true, reported: false });
  });

  it('ofise iletilmeyi bekleyen (çekim yok) kayıt kaldırılamaz ve rozette sayılır; "iletilemedi" kaydı yeniden gönderilebilir', async () => {
    const s = setup(rejected, 'RETRY');
    const a = await s.add(1);
    await s.outbox.flush();
    const waiting = (await s.outbox.get(a.clientId))!;
    expect(canDismiss(waiting)).toBe(false);
    expect(countsAsWaiting(waiting)).toBe(true);
    expect(await s.outbox.dismiss(a.clientId)).toBe(false);

    const g = setup({ '/maintenance/m1/complete': [{ status: 422, code: 'VALIDATION' }, { status: 200 }] }, 'GIVE_UP');
    const b = await g.add(1);
    await g.outbox.flush();
    g.tick(MIN_ATTEMPT_GAP_MS + 1);
    expect((await g.outbox.resend(b.clientId)).kind).toBe('SENT');
  });

  it('köprü: kalıcı hatada ofise içeriksiz kısa uyarı gönderilir; o da olmazsa vazgeçilir', async () => {
    const o = { ...item(1), seq: 1, createdAt: '2026-12-17T08:00:00.000Z', lastErrorStatus: 422, lastErrorCode: 'VALIDATION' } as OutboxItem;
    const bodies: unknown[] = [];
    const mk = (handler: (n: number) => ReturnType<typeof json>) => {
      let n = 0;
      const { api } = makeApi((c) => {
        const form = c.body as FormData;
        bodies.push({ data: JSON.parse(String(form.get('data'))), files: form.getAll('files').length });
        return handler(n++);
      });
      api.setAccessToken('A');
      return new ApiOutboxTransport(api, async (form, field, f) => form.append(field, new Blob(['x']), f.name), async () => null);
    };
    // 413 (gövde çok büyük) → dosyasız da 413 → kısa uyarı kabul edilir.
    const t1 = mk((n) => (n < 2 ? json(413, { code: 'PAYLOAD_TOO_LARGE', messageKey: 'errors.payload_too_large' }) : json(201, {})));
    expect(await t1.reportUnprocessed(o)).toBe('NOTIFIED');
    const last = bodies.at(-1) as { data: { clientId: string; payload: { omitted: boolean; files: number } }; files: number };
    expect(last.files).toBe(0);
    expect(last.data.payload).toMatchObject({ omitted: true, files: 1 });
    expect(last.data.clientId).toBe(o.clientId);
    // Dosya kaynaklı ret (çok büyük fotoğraf): dosyasız iletilir.
    const t2 = mk((n) => (n === 0 ? json(400, { code: 'FILE_TOO_LARGE', messageKey: 'errors.file_too_large' }) : json(201, {})));
    expect(await t2.reportUnprocessed(o)).toBe('OK_NO_FILES');
    // Hiçbiri olmuyorsa vazgeçilir; çekim giderse sonra denenir.
    expect(await mk(() => json(400, { code: 'VALIDATION', messageKey: 'errors.validation' })).reportUnprocessed(o)).toBe('GIVE_UP');
    expect(await mk((n) => (n === 0 ? json(400, { code: 'VALIDATION', messageKey: 'errors.validation' }) : json(503, {}))).reportUnprocessed(o)).toBe('RETRY');
  });
});

describe('mobil-26 (2) — "Sonra döneceğim" yanıtı kaybolduysa tekrar gönderimde işlenemedi görünmez', () => {
  it('yalnız belirsiz leave-site kaydında FAULT_NOT_IN_PROGRESS "zaten yapıldı" sayılır', async () => {
    const { alreadyApplied } = await import('./outbox');
    expect(alreadyApplied({ ambiguous: true, path: '/faults/f1/leave-site' }, 'FAULT_NOT_IN_PROGRESS')).toBe(true);
    expect(alreadyApplied({ ambiguous: false, path: '/faults/f1/leave-site' }, 'FAULT_NOT_IN_PROGRESS')).toBe(false);
    expect(alreadyApplied({ ambiguous: true, path: '/faults/f1/part-requests' }, 'FAULT_NOT_IN_PROGRESS')).toBe(false);
    expect(alreadyApplied({ ambiguous: true, path: '/faults/f1/complete' }, 'FAULT_CLOSED')).toBe(true);
    expect(alreadyApplied({ ambiguous: true, path: '/faults/f1/leave-site' }, null)).toBe(false);
  });
});

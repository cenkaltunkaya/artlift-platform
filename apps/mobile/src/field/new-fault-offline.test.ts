import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/ids', () => ({ newClientId: () => '00000000-0000-7000-8000-0000000000ff', newUuid: () => '00000000-0000-4000-8000-0000000000ff' }));

import { MemoryDb } from '../offline/memory-db';
import { MemoryFileStore } from '../offline/memory-files';
import { Outbox } from '../offline/outbox';
import { ApiOutboxTransport } from '../offline/transport';
import { json, makeApi, type Handler } from '../test/fakes';
import { openFault } from './actions';
import { waitingReason } from './feedback';
import { faultBody, localNewFaults, notReachedOfficeWarning, officePhoneOf, queuedFaultBody } from './new-fault';

const CID = '0193e2a0-0000-7000-8000-000000000001';
const ELEVATOR = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-24T07:30:00.000Z';

/** Kuyruk + gerçek API köprüsü; sunucu sahte. `net.up = false`: çekim yok. */
function setup(server: Handler) {
  let t = Date.parse('2026-12-24T07:30:00Z');
  const net = { up: false };
  const { api, calls } = makeApi((c) => (net.up ? server(c) : 'NETWORK'));
  api.setAccessToken('A');
  const db = new MemoryDb();
  const reported: string[] = [];
  const transport = new ApiOutboxTransport(api, async () => undefined, async () => null);
  const outbox = new Outbox({
    db,
    files: new MemoryFileStore(),
    transport: {
      send: (i) => transport.send(i),
      reportUnprocessed: async (i) => {
        reported.push(i.clientId);
        return 'OK';
      },
    },
    now: () => new Date(t),
  });
  const posts = () => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/faults'));
  return { outbox, net, posts, reported, tick: (ms: number) => (t += ms) };
}

const form = (trapped = false) => faultBody({ elevatorId: ELEVATOR, description: 'kapı kapanmıyor', trapped, working: false, selfAssign: true }, { canAssign: false, myUserId: 'u1' });
const open = (s: ReturnType<typeof setup>, trapped = false) => openFault(s.outbox, { clientId: CID, body: form(trapped), occurredAt: AT, label: 'Yeni arıza · AL-00001' });
const pkg = (faultIds: string[], generatedAt: string) => ({ faults: faultIds.map((id) => ({ id })), generatedAt });

describe('çekimsiz arıza açma (24.12.2026)', () => {
  it('çekim yokken kuyruğa girer; gövdede clientId ve telefondaki an (occurredAt) vardır; geçici satır görünür', async () => {
    const s = setup(() => json(201, { id: 'f1', number: 'AR-2026-0042', status: 'ASSIGNED' }));
    const item = await open(s);
    expect(item).toMatchObject({ clientId: CID, method: 'POST', path: '/faults', status: 'PENDING', multipart: false, alwaysReport: true, createdAt: AT });
    expect(item.body).toEqual({ elevatorId: ELEVATOR, description: 'kapı kapanmıyor', trapped: false, urgent: false, notWorking: true, clientId: CID, occurredAt: AT });
    const r = await s.outbox.flush();
    expect(r).toMatchObject({ sent: 0, stopped: 'RETRY' });
    const rows = localNewFaults(await s.outbox.list(), pkg([], '2026-12-24T06:00:00Z'));
    expect(rows).toEqual([
      { clientId: CID, elevatorId: ELEVATOR, description: 'kapı kapanmıyor', trapped: false, urgent: false, createdAt: AT, state: 'WAITING', faultId: null, number: null },
    ]);
    // Paket hiç inmemiş olsa da satır kaybolmaz.
    expect(localNewFaults(await s.outbox.list(), null)).toHaveLength(1);
  });

  it('tekrar gönderimde kimlik ve gövde AYNIDIR (sunucu aynı clientId ile ikinci arıza açmaz)', async () => {
    let n = 0;
    // İlk istek sunucuya ulaşır ama yanıt gelmez (5xx); ikincide sunucu ilk arızayı döner.
    const s = setup(() => (++n === 1 ? json(502, { code: 'BAD_GATEWAY', messageKey: 'errors.internal' }) : json(200, { id: 'f1', number: 'AR-2026-0042', status: 'ASSIGNED' })));
    await open(s);
    s.net.up = true;
    expect((await s.outbox.flush()).sent).toBe(0);
    s.tick(60_000);
    expect((await s.outbox.flush({ force: true })).sent).toBe(1);
    const [a, b] = s.posts();
    expect(s.posts()).toHaveLength(2);
    expect(a!.body).toEqual(b!.body);
    expect(a!.body).toMatchObject({ clientId: CID, occurredAt: AT });
    // Aynı kimlik kuyruğa ikinci kez giremez (çift dokunma).
    await expect(open(s)).rejects.toThrow();
    expect(await s.outbox.list()).toHaveLength(1);
  });

  it('gönderilince numara saklanır; paket yenilenene kadar "gönderildi" satırı, gerçek arıza gelince geçici satır KALKAR', async () => {
    const s = setup(() => json(201, { id: 'f1', number: 'AR-2026-0042', status: 'ASSIGNED', description: 'x', internal: { a: 1 } }));
    await open(s);
    s.net.up = true;
    s.tick(5 * 60_000);
    expect((await s.outbox.flush({ force: true })).sent).toBe(1);
    const items = await s.outbox.list();
    expect(items[0]).toMatchObject({ status: 'SENT', result: { id: 'f1', number: 'AR-2026-0042', status: 'ASSIGNED' } });
    // Telefondaki paket gönderimden eski: arıza henüz listede yok → numarasıyla tek satır.
    expect(localNewFaults(items, pkg([], '2026-12-24T07:00:00Z'))).toMatchObject([{ state: 'SENT', number: 'AR-2026-0042', faultId: 'f1' }]);
    // Paket yenilendi ve gerçek arıza geldi: geçici satır yok (aynı arıza iki kez görünmez).
    expect(localNewFaults(items, pkg(['f1'], '2026-12-24T07:36:00Z'))).toEqual([]);
    // Gerçek arıza eski pakette bile varsa (ör. bildirimle indi) yine tek satır.
    expect(localNewFaults(items, pkg(['f1'], '2026-12-24T07:00:00Z'))).toEqual([]);
    // Paket yenilendi ama arıza bende değil (havuza düştü): geçici satır yine kalkar.
    expect(localNewFaults(items, pkg([], '2026-12-24T07:36:00Z'))).toEqual([]);
  });

  it('sunucu reddederse kayıt kural reddi sayılmaz: ofise iletilir ve listede "işlenemedi" satırı kalır', async () => {
    const s = setup(() => json(409, { code: 'ELEVATOR_ARCHIVED', messageKey: 'errors.elevator_archived' }));
    await open(s, true);
    s.net.up = true;
    expect(await s.outbox.flush({ force: true })).toMatchObject({ sent: 0, unprocessed: 1 });
    const [item] = await s.outbox.list();
    expect(item).toMatchObject({ status: 'UNPROCESSED', ruleRejected: false, reported: true, lastErrorCode: 'ELEVATOR_ARCHIVED' });
    expect(s.reported).toEqual([CID]);
    expect(localNewFaults([item!], pkg([], AT))).toMatchObject([{ state: 'REJECTED', trapped: true }]);
  });

  it('mahsur / acil arıza çekimsiz açılırsa "ofise ulaşmadı" uyarısı gerekir; çekim varken ya da normal arızada gerekmez', () => {
    expect(notReachedOfficeWarning({ trapped: true }, false)).toBe(true);
    expect(notReachedOfficeWarning({ urgent: true }, false)).toBe(true);
    expect(notReachedOfficeWarning({ trapped: false, urgent: false }, false)).toBe(false);
    expect(notReachedOfficeWarning({ trapped: true }, true)).toBe(false);
    // Kuyruktaki geçici satır mahsur bilgisini taşır (listede uyarı ve "Ofisi ara" buna göre çıkar).
    const body = queuedFaultBody(form(true), CID, AT);
    expect(body).toMatchObject({ trapped: true, notWorking: true, clientId: CID });
  });

  it('"Ofisi ara": önce şu an aranacak numara (nöbet hattı), yoksa firma telefonu, o da yoksa boş', () => {
    expect(officePhoneOf({ callPhone: '+905321112233', phone: '+902241112233' })).toBe('+905321112233');
    expect(officePhoneOf({ callPhone: null, phone: '+902241112233' })).toBe('+902241112233');
    expect(officePhoneOf({})).toBeNull();
    expect(officePhoneOf(null)).toBeNull();
  });
});

describe('bekleyen kayıtta okunur sebep ("Son hata: NETWORK" yerine)', () => {
  const p = (x: Partial<Parameters<typeof waitingReason>[0]> = {}) => ({ status: 'PENDING' as const, attempts: 1, lastErrorStatus: null, lastErrorCode: 'NETWORK', ...x });
  it('çekim yoksa her bekleyen kayıt "internet yok"', () => {
    expect(waitingReason(p({ attempts: 0, lastErrorCode: null }), false)).toBe('NETWORK');
    expect(waitingReason(p({ lastErrorStatus: 503 }), false)).toBe('NETWORK');
  });
  it('çekim varken son denemenin sonucuna göre', () => {
    expect(waitingReason(p(), true)).toBe('NETWORK');
    expect(waitingReason(p({ lastErrorStatus: 502, lastErrorCode: 'INTERNAL' }), true)).toBe('SERVER');
    expect(waitingReason(p({ lastErrorStatus: 408 }), true)).toBe('SERVER');
    expect(waitingReason(p({ lastErrorStatus: 429 }), true)).toBe('BUSY');
    expect(waitingReason(p({ lastErrorStatus: 401, lastErrorCode: 'UNAUTHORIZED' }), true)).toBe('SESSION');
    expect(waitingReason(p({ lastErrorStatus: 426, lastErrorCode: 'APP_UPDATE_REQUIRED' }), true)).toBe('UPDATE');
  });
  it('henüz denenmemiş (çekim var) ya da bekleme dışındaki kayıtta metin yok', () => {
    expect(waitingReason(p({ attempts: 0, lastErrorCode: null }), true)).toBeNull();
    expect(waitingReason(p({ status: 'SENT' }), false)).toBeNull();
    expect(waitingReason(p({ status: 'UNPROCESSED', lastErrorStatus: 409 }), true)).toBeNull();
  });
  it('her sebebin tr ve en metni vardır; metinde teknik kod geçmez', async () => {
    const tr = (await import('@artlift/i18n/messages/tr.json')).default;
    const en = (await import('@artlift/i18n/messages/en.json')).default;
    for (const k of ['NETWORK', 'SERVER', 'BUSY', 'SESSION', 'UPDATE'] as const) {
      for (const m of [tr, en]) {
        const text = m.mobile.field.outbox.waiting[k];
        expect(text.length).toBeGreaterThan(10);
        expect(text).not.toMatch(/NETWORK|[A-Z]{2,}_[A-Z]+|\b[45]\d\d\b/);
      }
    }
    expect(tr.mobile.field.outbox.waiting.NETWORK).toContain('İnternet yok');
    expect(tr.mobile.field.outbox).not.toHaveProperty('lastError');
  });
});

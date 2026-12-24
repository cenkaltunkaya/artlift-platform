import { describe, expect, it, vi } from 'vitest';
import { MemoryDb } from '../offline/memory-db';
import { MemoryFileStore } from '../offline/memory-files';
import { Outbox } from '../offline/outbox';
import { META } from '../offline/sync';
import { json, makeApi, type Handler } from '../test/fakes';
import { availableSides, SessionManager, type Me } from './session';

const me = (id: string, perms: string[] = ['maintenance.perform'], customer = false): Me => ({
  user: { id, firstName: 'A', lastName: 'B', phone: '+905000000000', email: null, locale: 'tr', totpEnabled: false, mustChangePassword: false },
  roles: [{ id: 'r', name: 'R', side: customer ? 'CUSTOMER' : 'COMPANY' }],
  permissions: perms,
  isOwner: false,
  twoFactorSetupRequired: false,
  tenant: { name: 'Artlift', primaryColor: null, logoUrl: null },
});

function setup(handler: Handler, refresh: string | null = 'R1') {
  const db = new MemoryDb();
  const files = new MemoryFileStore();
  const onWiped = vi.fn();
  let session!: SessionManager;
  const { api, tokens } = makeApi(handler, { refresh, hooks: { onSessionWipe: () => session.wipe(), onSessionExpired: () => session.expired() } });
  const outbox = new Outbox({
    db,
    files,
    transport: { send: async () => ({ status: null }), reportUnprocessed: async () => 'RETRY' },
  });
  session = new SessionManager({ api, db, files, pendingCount: async () => (await outbox.pendingSummary()).count, onWiped });
  return { db, files, api, tokens, outbox, session, onWiped };
}

const queue = async (s: ReturnType<typeof setup>) => {
  await s.files.keep('c1', 'file:///a.jpg', 'a.jpg');
  await s.outbox.enqueue({ clientId: 'c1', action: 'FAULT_COMPLETE', method: 'POST', path: '/faults/f/complete', body: {}, multipart: true, files: [{ field: 'photos', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg' }], label: 'x' });
  await s.db.setMeta(META.package, '{"userId":"u1"}');
};

describe('oturum', () => {
  it('SESSION_WIPE: paket, kuyruk, dosyalar ve token silinir; giriş ekranı "silindi" sebebiyle açılır', async () => {
    const s = setup((c) =>
      c.url.endsWith('/auth/refresh') ? json(401, { code: 'SESSION_WIPE', messageKey: 'errors.session_wipe' }) : json(401, { code: 'UNAUTHORIZED', messageKey: 'x' }),
    );
    await queue(s);
    await s.session.restore();
    expect(s.session.state).toEqual({ status: 'signedOut', reason: 'wiped' });
    expect(await s.db.getMeta(META.package)).toBeNull();
    expect(await s.outbox.list()).toHaveLength(0);
    expect(s.files.kept.size).toBe(0);
    expect(s.tokens.refresh).toBeNull();
    expect(s.onWiped).toHaveBeenCalled();
  });

  it('süresi dolan oturumda veri SİLİNMEZ (aynı kişi girince kuyruk devam eder)', async () => {
    const s = setup(() => json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' }));
    await queue(s);
    await s.session.restore();
    expect(s.session.state).toEqual({ status: 'signedOut', reason: 'expired' });
    expect(await s.outbox.list()).toHaveLength(1);
    expect(s.files.kept.size).toBe(1);
  });

  it('çekim yokken son bilinen kişiyle çevrimdışı açılır', async () => {
    const online = setup((c) => (c.url.endsWith('/auth/refresh') ? json(200, { accessToken: 'A', refreshToken: 'R2', mustChangePassword: false }) : json(200, me('u1'))));
    await online.session.restore();
    expect(online.session.state).toMatchObject({ status: 'signedIn', side: 'field', offline: false });
    // aynı veritabanıyla, çekimsiz
    const off = setup(() => 'NETWORK');
    await off.db.setMeta('session.me', JSON.stringify(me('u1')));
    await off.session.restore();
    expect(off.session.state).toMatchObject({ status: 'signedIn', offline: true });
  });

  it('sunucu hatasında (5xx) kişi giriş ekranına ATILMAZ: son bilinen kişiyle açılır, token ve kuyruk durur', async () => {
    const s = setup((c) => (c.url.endsWith('/auth/refresh') ? json(503, { code: 'INTERNAL', messageKey: 'errors.internal' }) : json(200, me('u1'))));
    await queue(s);
    await s.db.setMeta('session.me', JSON.stringify(me('u1')));
    await s.session.restore();
    expect(s.session.state).toMatchObject({ status: 'signedIn', offline: true, side: 'field' });
    expect(s.tokens.refresh).toBe('R1');
    expect(await s.outbox.list()).toHaveLength(1);
    // Token yenilendi ama /me sunucu hatası verdi: yine çevrimdışı açılır.
    const s2 = setup((c) => (c.url.endsWith('/auth/refresh') ? json(200, { accessToken: 'A', refreshToken: 'R2', mustChangePassword: false }) : json(502, { code: 'INTERNAL', messageKey: 'errors.internal' })));
    await s2.db.setMeta('session.me', JSON.stringify(me('u1')));
    await s2.session.restore();
    expect(s2.session.state).toMatchObject({ status: 'signedIn', offline: true });
  });

  it('telefonda kişi kaydı yoksa (hiç giriş yapılmamış) çekimsiz açılış giriş ekranına gider', async () => {
    const s = setup(() => 'NETWORK');
    await s.session.restore();
    expect(s.session.state).toEqual({ status: 'signedOut', reason: null });
  });

  it('çekim "var ama gitmiyor": yanıt beklenmeden çevrimdışı açılır; yanıt sonradan gelince oturum çevrimiçi olur', async () => {
    const db = new MemoryDb();
    await db.setMeta('session.me', JSON.stringify(me('u1')));
    let release!: (r: Response) => void;
    const hang = new Promise<Response>((r) => (release = r));
    const fetchImpl = (async (url: RequestInfo | URL) =>
      String(url).endsWith('/auth/refresh')
        ? new Response(JSON.stringify({ accessToken: 'A', refreshToken: 'R2', mustChangePassword: false }), { status: 200, headers: { 'content-type': 'application/json' } })
        : hang) as typeof fetch;
    const { api } = makeApi(() => 'NETWORK', { refresh: 'R1', hooks: { fetch: fetchImpl } });
    const session = new SessionManager({ api, db, files: new MemoryFileStore(), pendingCount: async () => 0 });
    await session.restore({ offlineAfterMs: 20 });
    expect(session.state).toMatchObject({ status: 'signedIn', offline: true, me: { user: { id: 'u1' } } });
    const fresh = me('u1', ['maintenance.perform', 'fault.open']);
    release(new Response(JSON.stringify(fresh), { status: 200, headers: { 'content-type': 'application/json' } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(session.state).toMatchObject({ status: 'signedIn', offline: false, me: { permissions: ['maintenance.perform', 'fault.open'] } });
  });

  it('çevrimdışı açılmış oturum: çekim gelince kişi bilgisi tazelenir; çekim yoksa aynen kalır; oturum geçersizse veri silinmeden giriş istenir', async () => {
    const net = { mode: 'off' as 'off' | 'on' | 'expired' };
    const s = setup((c) => {
      if (net.mode === 'off') return 'NETWORK';
      if (net.mode === 'expired') return json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' });
      return c.url.endsWith('/auth/refresh') ? json(200, { accessToken: 'A', refreshToken: 'R2', mustChangePassword: false }) : json(200, { ...me('u1'), tenant: { name: 'Artlift', primaryColor: null, logoUrl: null, phone: '+902241112233', callPhone: '+905321112233' } });
    });
    await queue(s);
    await s.db.setMeta('session.me', JSON.stringify(me('u1')));
    await s.session.restore();
    expect(s.session.state).toMatchObject({ status: 'signedIn', offline: true });
    await s.session.revalidate();
    expect(s.session.state).toMatchObject({ status: 'signedIn', offline: true });
    net.mode = 'on';
    await s.session.revalidate();
    expect(s.session.state).toMatchObject({ status: 'signedIn', offline: false, me: { tenant: { callPhone: '+905321112233' } } });
    expect(JSON.parse((await s.db.getMeta('session.me'))!)).toMatchObject({ tenant: { callPhone: '+905321112233' } });

    const e = setup((c) => (net.mode === 'expired' ? json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' }) : 'NETWORK'));
    net.mode = 'off';
    await queue(e);
    await e.db.setMeta('session.me', JSON.stringify(me('u1')));
    await e.session.restore();
    expect(e.session.state).toMatchObject({ status: 'signedIn', offline: true });
    net.mode = 'expired';
    await e.session.revalidate();
    expect(e.session.state).toEqual({ status: 'signedOut', reason: 'expired' });
    expect(await e.outbox.list()).toHaveLength(1);
  });

  it('çıkışta bekleyen kayıt varsa ikinci onay ister; onaylanınca veri silinir', async () => {
    const s = setup(() => json(204));
    await queue(s);
    expect(await s.session.logout()).toEqual({ done: false, pending: 1 });
    expect(await s.outbox.list()).toHaveLength(1);
    expect(await s.session.logout({ force: true })).toEqual({ done: true, pending: 1 });
    expect(await s.outbox.list()).toHaveLength(0);
    expect(s.session.state).toEqual({ status: 'signedOut', reason: 'logout' });
  });

  it('başka kişi giriş yaparsa önceki kişinin bekleyen kaydı için uyarı, onayla silinir; yeni kişinin token\'ı korunur', async () => {
    const s = setup((c) => {
      if (c.url.endsWith('/auth/login')) return json(200, { accessToken: 'A2', refreshToken: 'R-new', mustChangePassword: false });
      if (c.url.endsWith('/auth/logout')) return json(204);
      return json(200, me('u2'));
    }, null);
    await s.db.setMeta(META.owner, 'u1');
    await queue(s);
    const first = await s.session.login({ phone: '+905000000001', password: 'x' });
    expect(first).toEqual({ ok: false, reason: 'OTHER_USER_PENDING', pending: 1 });
    expect(await s.outbox.list()).toHaveLength(1);
    const second = await s.session.login({ phone: '+905000000001', password: 'x' }, { discardOthers: true });
    expect(second).toMatchObject({ ok: true });
    expect(await s.outbox.list()).toHaveLength(0);
    expect(s.tokens.refresh).toBe('R-new');
    expect(await s.db.getMeta(META.owner)).toBe('u2');
  });

  it('rol tarafları: teknisyen saha, ofis, müşteri; ikisi varsa seçim', () => {
    expect(availableSides(me('u', ['maintenance.perform', 'fault.claim']))).toEqual(['field']);
    expect(availableSides(me('u', ['fault.read', 'fault.assign']))).toEqual(['office']);
    expect(availableSides(me('u', ['portal.read', 'portal.report'], true))).toEqual(['portal']);
    expect(availableSides({ roles: [{ id: 'a', name: 'T', side: 'COMPANY' }, { id: 'b', name: 'Y', side: 'CUSTOMER' }], permissions: ['fault.claim', 'portal.read'] })).toEqual(['field', 'portal']);
  });
});

import { describe, expect, it } from 'vitest';
import { afterSidePick, gateRedirect } from './gate';
import { availableSides, type Me, type SessionState, type Side } from './session';

const owner: Me = {
  user: { id: 'u1', firstName: 'A', lastName: 'B', phone: '05000000000', email: null, locale: 'tr', totpEnabled: false, mustChangePassword: false },
  roles: [{ id: 'r1', name: 'Yetkili', side: 'COMPANY' }],
  permissions: ['maintenance.perform', 'fault.read', 'portal.read'],
  isOwner: true,
  twoFactorSetupRequired: false,
  tenant: { name: 'T', primaryColor: null, logoUrl: null },
};
const signedIn = (side: Side | null): SessionState => ({ status: 'signedIn', me: owner, side, offline: false });
const go = (session: SessionState, segments: string[], update = false) => gateRedirect({ session, update, segments });

describe('kapı yönlendirmesi', () => {
  it('oturum yüklenirken hiçbir yere göndermez', () => {
    expect(go({ status: 'loading' }, [])).toBeNull();
  });

  it('oturum yoksa girişe gönderir; girişteyken yerinde bırakır', () => {
    const out: SessionState = { status: 'signedOut', reason: null };
    expect(go(out, [])).toBe('/login');
    expect(go(out, ['field', '(tabs)'])).toBe('/login');
    expect(go(out, ['login'])).toBeNull();
  });

  it('taraf seçilmemişse seçim ekranına gönderir', () => {
    expect(go(signedIn(null), [])).toBe('/choose-side');
    expect(go(signedIn(null), ['login'])).toBe('/choose-side');
    expect(go(signedIn(null), ['choose-side'])).toBeNull();
  });

  it('taraf seçiliyken açılış ve giriş ekranından tarafın ana ekranına gönderir', () => {
    expect(go(signedIn('office'), [])).toBe('/office');
    expect(go(signedIn('field'), ['login'])).toBe('/field');
  });

  it('başka tarafın ekranındaysa seçili tarafa çevirir; ortak yollar açık kalır', () => {
    expect(go(signedIn('office'), ['field', '(tabs)', 'me'])).toBe('/office');
    expect(go(signedIn('office'), ['office', '(tabs)'])).toBeNull();
    expect(go(signedIn('office'), ['account', 'delete'])).toBeNull();
    expect(go(signedIn('office'), ['q', 'abc'])).toBeNull();
  });

  it('zorunlu güncellemede güncelleme ekranına gönderir; bekleyen kayıtlar ekranı açık kalır', () => {
    expect(go(signedIn('field'), ['field', '(tabs)'], true)).toBe('/update');
    expect(go({ status: 'signedOut', reason: null }, ['login'], true)).toBe('/update');
    expect(go(signedIn('field'), ['update'], true)).toBeNull();
    expect(go(signedIn('field'), ['field', '(tabs)', 'outbox'], true)).toBeNull();
  });
});

describe('taraf seçimi (mobil-01: seçimden sonra ekranda takılı kalma)', () => {
  it('firma sahibinin birden fazla tarafı vardır', () => {
    expect(availableSides(owner)).toEqual(['field', 'office', 'portal']);
  });

  it('kapı, taraf seçildikten sonra seçim ekranından kendiliğinden çıkarmaz (takılmanın sebebi)', () => {
    expect(go(signedIn('field'), ['choose-side'])).toBeNull();
  });

  it('seçilen tarafın ana ekranına geçilir (ilk seçim ve "Ekranları değiştir")', () => {
    const sides = availableSides(owner);
    expect(afterSidePick('field', sides)).toBe('/field');
    expect(afterSidePick('office', sides)).toBe('/office');
    expect(afterSidePick('portal', sides)).toBe('/portal');
  });

  it('seçimden sonra gidilen adres kapıdan geri çevrilmez', () => {
    for (const s of availableSides(owner)) {
      const to = afterSidePick(s, availableSides(owner))!;
      expect(go(signedIn(s), [to.slice(1), '(tabs)'])).toBeNull();
    }
  });

  it('yetkisi olmayan tarafa geçiş yoktur', () => {
    expect(afterSidePick('office', ['field'])).toBeNull();
  });
});

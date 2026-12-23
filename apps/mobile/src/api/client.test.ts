import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './client';
import { json, makeApi } from '../test/fakes';

describe('ApiClient', () => {
  it('her istekte mobil başlıklarını ve Bearer token gönderir', async () => {
    const { api, calls } = makeApi(() => json(200, { ok: true }));
    api.setAccessToken('A1');
    await api.get('/me');
    expect(calls[0]!.headers).toMatchObject({
      'x-client': 'mobile',
      'x-tenant': 'artlift',
      'x-app-version': '1.0.0',
      'x-app-platform': 'android',
      authorization: 'Bearer A1',
    });
  });

  it('girişte token gövdeden alınır, yenileme token güvenli depoya yazılır', async () => {
    const { api, tokens } = makeApi((c) =>
      c.url.endsWith('/auth/login') ? json(200, { accessToken: 'A', refreshToken: 'R', mustChangePassword: false }) : json(200, {}),
    );
    await api.login({ phone: '+905000000000', password: 'x' });
    expect(tokens.refresh).toBe('R');
    expect(api.hasAccessToken).toBe(true);
  });

  it('iki adımlı doğrulama gerekiyorsa TOTP_REQUIRED hatası döner', async () => {
    const { api } = makeApi(() => json(401, { code: 'TOTP_REQUIRED', messageKey: 'errors.totp_required' }));
    await expect(api.login({ phone: '+905000000000', password: 'x' })).rejects.toMatchObject({ status: 401, code: 'TOTP_REQUIRED' });
  });

  it('aynı anda 401 alan beş istek için tek yenileme yapılır (tek uçuş)', async () => {
    let refreshes = 0;
    const { api, tokens } = makeApi(
      (c) => {
        if (c.url.endsWith('/auth/refresh')) {
          refreshes++;
          return json(200, { accessToken: 'NEW', refreshToken: 'R2', mustChangePassword: false });
        }
        return c.headers.authorization === 'Bearer NEW' ? json(200, { ok: 1 }) : json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' });
      },
      { refresh: 'R1' },
    );
    api.setAccessToken('OLD');
    const r = await Promise.all([1, 2, 3, 4, 5].map(() => api.get('/x')));
    expect(r).toHaveLength(5);
    expect(refreshes).toBe(1);
    expect(tokens.refresh).toBe('R2');
  });

  it('yenileme SESSION_WIPE dönerse silme kancası çağrılır', async () => {
    const onSessionWipe = vi.fn();
    const onSessionExpired = vi.fn();
    const { api } = makeApi(
      (c) =>
        c.url.endsWith('/auth/refresh')
          ? json(401, { code: 'SESSION_WIPE', messageKey: 'errors.session_wipe' })
          : json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' }),
      { refresh: 'R1', hooks: { onSessionWipe, onSessionExpired } },
    );
    api.setAccessToken('OLD');
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'SESSION_WIPE' });
    expect(onSessionWipe).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('süresi dolan oturumda yalnız yeniden giriş istenir (silme yok)', async () => {
    const onSessionWipe = vi.fn();
    const onSessionExpired = vi.fn();
    const { api, tokens } = makeApi(() => json(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' }), {
      refresh: 'R1',
      hooks: { onSessionWipe, onSessionExpired },
    });
    api.setAccessToken('OLD');
    await expect(api.get('/x')).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(onSessionWipe).not.toHaveBeenCalled();
    expect(tokens.refresh).toBeNull();
  });

  it('istek doğrudan SESSION_WIPE alırsa (pasife alınan kişi) silme kancası çağrılır', async () => {
    const onSessionWipe = vi.fn();
    const { api } = makeApi(() => json(401, { code: 'SESSION_WIPE', messageKey: 'errors.session_wipe' }), {
      refresh: 'R1',
      hooks: { onSessionWipe },
    });
    api.setAccessToken('A');
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'SESSION_WIPE' });
    expect(onSessionWipe).toHaveBeenCalledTimes(1);
  });

  it('426 APP_UPDATE_REQUIRED güncelleme kancasını sürüm ve mağaza adresiyle çağırır', async () => {
    const onUpdateRequired = vi.fn();
    const { api } = makeApi(
      () => json(426, { code: 'APP_UPDATE_REQUIRED', messageKey: 'errors.app_update_required', meta: { minVersion: '1.2.0', storeUrl: 'https://play/x' } }),
      { hooks: { onUpdateRequired } },
    );
    api.setAccessToken('A');
    await expect(api.post('/faults/1/claim')).rejects.toMatchObject({ status: 426 });
    expect(onUpdateRequired).toHaveBeenCalledWith({ minVersion: '1.2.0', storeUrl: 'https://play/x' });
  });

  it('ağ hatası status 0 (NETWORK) olarak döner; yenileme ağ hatasında oturum düşmez', async () => {
    const onSessionExpired = vi.fn();
    const { api, tokens } = makeApi(() => 'NETWORK', { refresh: 'R1', hooks: { onSessionExpired } });
    await expect(api.get('/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(tokens.refresh).toBe('R1');
  });
});

describe('ApiClient.imageHeaders', () => {
  it('resim isteğinde Bearer ve firma başlığı gider, JSON accept gitmez', () => {
    const { api } = makeApi(() => json(200, {}));
    expect(api.imageHeaders().authorization).toBeUndefined();
    api.setAccessToken('A1');
    const h = api.imageHeaders();
    expect(h).toMatchObject({ authorization: 'Bearer A1', 'x-tenant': 'artlift', 'x-client': 'mobile' });
    expect(h.accept).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { missingRefresh } from './missing-refresh';

const base = { found: false, loading: false, online: true, tried: false, syncing: false };

describe('missingRefresh (mobil-02: bildirimden açılan arıza pakette yoksa)', () => {
  it('kayıt pakette varsa bir şey yapılmaz', () => {
    expect(missingRefresh({ ...base, found: true })).toBe('NONE');
  });
  it('çekim varken ilk seferde kendiliğinden yenilenir', () => {
    expect(missingRefresh(base)).toBe('AUTO');
  });
  it('yenileme sürerken "telefonda yok" yazılmaz', () => {
    expect(missingRefresh({ ...base, tried: true, syncing: true })).toBe('WAIT');
    expect(missingRefresh({ ...base, loading: true })).toBe('WAIT');
  });
  it('bir kez denendiyse yeniden kendiliğinden denenmez: mesaj ve Yenile düğmesi', () => {
    expect(missingRefresh({ ...base, tried: true })).toBe('MANUAL');
  });
  it('çekim yoksa istek atılmaz: mesaj ve Yenile düğmesi', () => {
    expect(missingRefresh({ ...base, online: false })).toBe('MANUAL');
  });
});

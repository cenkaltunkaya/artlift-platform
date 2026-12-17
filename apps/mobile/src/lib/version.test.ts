import { describe, expect, it } from 'vitest';
import { versionState } from './version';
import { uuidv7 } from './uuid';

const cfg = { minVersion: '1.2.0', latestVersion: '1.4.0', storeUrls: { ios: 'https://apps/x', android: 'https://play/x' }, webUrl: 'https://w' };

describe('sürüm denetimi', () => {
  it('en düşük sürümden eski uygulama güncelleme ister', () => {
    expect(versionState('1.1.9', cfg, 'android')).toMatchObject({ required: true, storeUrl: 'https://play/x' });
    expect(versionState('1.2.0', cfg, 'ios')).toMatchObject({ required: false, available: true, storeUrl: 'https://apps/x' });
    expect(versionState('1.4.0', cfg, 'ios')).toMatchObject({ required: false, available: false });
  });
  it('biçimsiz sürüm eski sayılır', () => {
    expect(versionState('abc', cfg, 'android').required).toBe(true);
  });
});

describe('uuidv7', () => {
  it('sürüm 7 ve zaman sıralı', () => {
    const rnd = (n: number) => new Uint8Array(n).fill(0xab);
    const a = uuidv7(rnd, 1_700_000_000_000);
    const b = uuidv7(rnd, 1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});

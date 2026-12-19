import { acceptLocation } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import { LocationService } from './location';

const C = { latitude: 40.2, longitude: 28.9, accuracy: 12 };
const MIN = 60_000;

describe('konum kuralı (son 10 dakika)', () => {
  it('canlı konum alınırsa LIVE gönderilir ve hatırlanır', async () => {
    let t = 1_000_000;
    const s = new LocationService(async () => C, () => t);
    const loc = await s.forAction(t);
    expect(loc).toMatchObject({ source: 'LIVE', latitude: 40.2 });
    expect(s.lastKnown?.at).toBe(t);
  });

  it('canlı konum yoksa 6 dk önceki konum PREVIOUS olarak gönderilir ve sunucu kuralı kabul eder', async () => {
    let t = 10_000_000;
    let live: typeof C | null = C;
    const s = new LocationService(async () => live, () => t);
    await s.forAction(t); // binaya girerken
    live = null;
    t += 6 * MIN; // makine dairesi
    const loc = await s.forAction(t, 10);
    expect(loc).toMatchObject({ source: 'PREVIOUS' });
    expect(acceptLocation(loc!, new Date(t))).toMatchObject({ source: 'PREVIOUS' });
  });

  it('11 dk önceki konum kullanılmaz (konum yok)', async () => {
    let t = 10_000_000;
    let live: typeof C | null = C;
    const s = new LocationService(async () => live, () => t);
    await s.forAction(t);
    live = null;
    t += 11 * MIN;
    expect(await s.forAction(t, 10)).toBeNull();
  });

  it('canlı konum 15 sn içinde gelmezse beklemeden önceki konuma düşer', async () => {
    let t = 5_000_000;
    const s = new LocationService(() => new Promise(() => undefined), () => t);
    s.remember(C, t - 2 * MIN);
    const loc = await s.forAction(t, 20);
    expect(loc?.source).toBe('PREVIOUS');
  });

  it('kuyrukta bekleyen işlemde işlem anı esas alınır (gönderim anı değil)', () => {
    const t = 50_000_000;
    const s = new LocationService(async () => null, () => t + 60 * MIN);
    s.remember(C, t - 3 * MIN);
    expect(s.previousFor(t)?.source).toBe('PREVIOUS');
    expect(s.previousFor(t + 60 * MIN)).toBeNull();
  });

  it('ilk konum penceresi: izleyicinin her okuması "son konum" olarak hatırlanır; izleyici yoksa hemen "unavailable"', async () => {
    let t = 2_000_000;
    let push: ((c: typeof C) => void) | null = null;
    const s = new LocationService(async () => null, () => t, async (onFix) => {
      push = onFix;
      return () => (push = null);
    });
    const fixes: number[] = [];
    const stop = await s.watch((c) => fixes.push(c.accuracy ?? -1), () => undefined);
    push!({ ...C, accuracy: 80 });
    t += 1000;
    push!({ ...C, accuracy: 20 });
    expect(fixes).toEqual([80, 20]);
    expect(s.lastKnown?.coords.accuracy).toBe(20);
    stop();
    expect(push).toBeNull();
    const errors: string[] = [];
    await new LocationService(async () => null).watch(() => undefined, (k) => errors.push(k));
    expect(errors).toEqual(['unavailable']);
  });
});

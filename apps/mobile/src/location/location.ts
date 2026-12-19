import { PREVIOUS_LOCATION_MAX_AGE_MINUTES, type FieldLocation } from '@artlift/shared';

/**
 * Konum kuralı (mimari M.3 "son 10 dakika"): konum yalnız uygulama açıkken ve iş anında alınır (QR, başlat, varış).
 * İş anında 15 sn içinde konum alınamazsa ve son alınan konum 10 dakikadan yeniyse o gönderilir
 * (`source: 'PREVIOUS'`, `capturedAt` ile). Daha eskiyse konum yok sayılır (sunucunun "konum zorunlu" kuralı işler).
 * Arka planda konum İSTENMEZ.
 */
export type Coords = { latitude: number; longitude: number; accuracy?: number | null };
export type LiveLocationProvider = (timeoutMs: number) => Promise<Coords | null>;
/** Sürekli konum (ilk konum kaydı penceresi). Döndürdüğü işlev izlemeyi durdurur. */
export type LocationWatcher = (onFix: (c: Coords) => void, onError: (kind: 'denied' | 'unavailable') => void) => Promise<() => void>;

export const LIVE_TIMEOUT_MS = 15_000;
export const PREVIOUS_MAX_AGE_MS = PREVIOUS_LOCATION_MAX_AGE_MINUTES * 60_000;

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(null);
      },
    );
  });

const pick = (c: Coords) => ({
  latitude: c.latitude,
  longitude: c.longitude,
  ...(c.accuracy == null ? {} : { accuracy: Math.max(0, Math.min(100000, c.accuracy)) }),
});

export class LocationService {
  private last: { coords: Coords; at: number } | null = null;

  constructor(
    private readonly live: LiveLocationProvider,
    private readonly now: () => number = () => Date.now(),
    private readonly watcher: LocationWatcher | null = null,
  ) {}

  /**
   * 19.12.2026 — ilk işlemde konum kaydı: pencere açıkken konum sürekli alınır; her okuma "son konum" olarak da
   * hatırlanır. İzleyici yoksa (ör. desteklenmeyen platform) hemen "unavailable".
   */
  async watch(onFix: (c: Coords, at: number) => void, onError: (kind: 'denied' | 'unavailable') => void): Promise<() => void> {
    if (!this.watcher) {
      onError('unavailable');
      return () => undefined;
    }
    return this.watcher((c) => {
      const at = this.now();
      this.remember(c, at);
      onFix(c, at);
    }, onError);
  }

  /** Uygulama başka bir anda (ör. QR ekranı açılınca) konum aldıysa hatırlanır. */
  remember(coords: Coords, at = this.now()) {
    if (!this.last || at >= this.last.at) this.last = { coords, at };
  }

  get lastKnown() {
    return this.last;
  }

  forget() {
    this.last = null;
  }

  /**
   * İş anı için konum: önce canlı (en çok 15 sn), olmazsa son 10 dakikadaki önceki konum, o da yoksa null.
   * `actionAt`: işlemin telefondaki anı (isteğe `at`/`occurredAt` olarak da yazılır).
   */
  async forAction(actionAt = this.now(), timeoutMs = LIVE_TIMEOUT_MS): Promise<FieldLocation | null> {
    const c = await withTimeout(this.live(timeoutMs), timeoutMs);
    if (c) {
      const at = this.now();
      this.remember(c, at);
      return { ...pick(c), source: 'LIVE', capturedAt: new Date(at).toISOString() };
    }
    return this.previousFor(actionAt);
  }

  /** Son konum işlem anından en çok 10 dk önceyse PREVIOUS olarak döner. */
  previousFor(actionAt: number): FieldLocation | null {
    if (!this.last) return null;
    const age = actionAt - this.last.at;
    if (age > PREVIOUS_MAX_AGE_MS || age < -60_000) return null;
    return { ...pick(this.last.coords), source: 'PREVIOUS', capturedAt: new Date(this.last.at).toISOString() };
  }
}

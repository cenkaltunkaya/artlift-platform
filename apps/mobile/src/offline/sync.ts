import { ApiError, type ApiClient } from '../api/client';
import type { Catalog, FieldPackage } from '../field/types';
import type { LocalDb } from './types';

/**
 * Teknisyenin saha paketi ve malzeme kataloğu (mimari M.3). Tam paket + ETag: değişmemişse sunucu 304 döner ve
 * telefondaki paket aynen kullanılır. Paket bütün olarak değiştirilir (kapsamdan çıkan kayıt kendiliğinden düşer).
 */
export const META = {
  package: 'field.package',
  packageEtag: 'field.package.etag',
  packageAt: 'field.package.at',
  catalog: 'field.catalog',
  catalogEtag: 'field.catalog.etag',
  owner: 'owner.userId',
} as const;

/** Ön planda otomatik yenileme aralığı. */
export const SYNC_INTERVAL_MS = 15 * 60_000;

export type SyncOutcome = 'UPDATED' | 'NOT_MODIFIED' | 'OFFLINE' | 'FORBIDDEN';

export class FieldSync {
  private inflight: Promise<SyncOutcome> | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly db: LocalDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getPackage(): Promise<FieldPackage | null> {
    const raw = await this.db.getMeta(META.package);
    return raw ? (JSON.parse(raw) as FieldPackage) : null;
  }

  async getCatalog(): Promise<Catalog | null> {
    const raw = await this.db.getMeta(META.catalog);
    return raw ? (JSON.parse(raw) as Catalog) : null;
  }

  /** Son başarılı denetim anı (304 dahil): ekranda "Son güncelleme: 08:12". */
  async lastSyncedAt(): Promise<string | null> {
    return this.db.getMeta(META.packageAt);
  }

  refresh(): Promise<SyncOutcome> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchEtagged(path: string, dataKey: string, etagKey: string): Promise<SyncOutcome> {
    const etag = await this.db.getMeta(etagKey);
    const has = !!(await this.db.getMeta(dataKey));
    try {
      const r = await this.api.raw(path, { headers: etag && has ? { 'if-none-match': etag } : {} });
      if (r.status === 304) return 'NOT_MODIFIED';
      await this.db.setMeta(dataKey, JSON.stringify(r.data));
      await this.db.setMeta(etagKey, r.headers.get('etag'));
      return 'UPDATED';
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return 'FORBIDDEN';
      if (e instanceof ApiError && e.isNetwork) return 'OFFLINE';
      throw e;
    }
  }

  private async doRefresh(): Promise<SyncOutcome> {
    const r = await this.fetchEtagged('/field/sync', META.package, META.packageEtag);
    if (r === 'UPDATED' || r === 'NOT_MODIFIED') {
      await this.db.setMeta(META.packageAt, this.now().toISOString());
      // Katalog seyrek değişir; paketle birlikte ETag'le denetlenir (hatası paketi bozmaz).
      await this.fetchEtagged('/field/sync/catalog', META.catalog, META.catalogEtag).catch(() => 'OFFLINE');
    }
    return r;
  }
}

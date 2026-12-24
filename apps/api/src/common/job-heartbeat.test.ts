import { afterEach, describe, expect, it } from 'vitest';
import { jobBeats, registerJob, resetJobs, tenantScanFailed, trackJob } from './job-heartbeat.js';

/** Denetim 24.12.2026, mimari-17: bir firmadaki hata sıradaki firmaların taramasını durdurmaz; iş yine "başarısız" sayılır. */
describe('firma firma tarama: hata yalıtımı', () => {
  afterEach(() => resetJobs());

  it('ilk firma hata verse de ikinci firma taranır ve iş başarısız işaretlenir', async () => {
    registerJob('contracts', 60_000);
    const scanned: string[] = [];
    await trackJob('contracts', async () => {
      for (const t of [{ id: 'firma-1' }, { id: 'firma-2' }]) try {
        if (t.id === 'firma-1') throw new Error('bozuk ayar');
        scanned.push(t.id);
      } catch (e) {
        tenantScanFailed('contracts', t.id, e);
      }
    });
    expect(scanned).toEqual(['firma-2']);
    const beat = jobBeats().find((j) => j.name === 'contracts')!;
    expect(beat.lastOk).toBe(false);
    expect(beat.lastError).toBe('bozuk ayar');
    expect(beat.consecutiveFailures).toBe(1);
  });

  it('iş dışında çağrılırsa yalnız günlüğe yazar, hata fırlatmaz', () => {
    expect(() => tenantScanFailed('contracts', 'firma-1', new Error('x'))).not.toThrow();
  });
});

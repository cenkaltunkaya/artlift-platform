import { describe, expect, it, vi } from 'vitest';
import { runBackgroundWork } from './background-run';
import { MemoryDb } from './memory-db';
import { MemoryFileStore } from './memory-files';
import { Outbox, type OutboxTransport } from './outbox';
import type { FlushResult } from './outbox';

const flushResult = (p: Partial<FlushResult> = {}): FlushResult => ({ sent: 0, unprocessed: 0, stopped: null, wiped: false, ...p });

describe('arka planda gönderim (mobil-04)', () => {
  it('giriş yapılmamışsa hiçbir şey yapılmaz', async () => {
    const flush = vi.fn(async () => flushResult());
    const refresh = vi.fn(async () => 'UPDATED' as const);
    const r = await runBackgroundWork({ hasSession: async () => false, outbox: { pendingSummary: async () => ({ count: 2 }), flush }, sync: { getPackage: async () => ({}), refresh } });
    expect(r.ran).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('bekleyen kayıtlar gerçek kuyrukla gönderilir (uygulama açılmadan) ve paket tazelenir', async () => {
    const sent: string[] = [];
    const transport: OutboxTransport = { send: async (i) => (sent.push(i.path), { status: 200 }), reportUnprocessed: async () => 'OK' };
    const outbox = new Outbox({ db: new MemoryDb(), files: new MemoryFileStore(), transport });
    await outbox.enqueue({ clientId: 'a', action: 'MAINTENANCE_COMPLETE', method: 'POST', path: '/maintenance/m1/complete', body: {}, multipart: false, files: [], label: '#1' });
    await outbox.enqueue({ clientId: 'b', action: 'FAULT_COMPLETE', method: 'POST', path: '/faults/f1/complete', body: {}, multipart: false, files: [], label: '#2' });
    const refresh = vi.fn(async () => 'NOT_MODIFIED' as const);
    const r = await runBackgroundWork({ hasSession: async () => true, outbox, sync: { getPackage: async () => ({ generatedAt: 'x' }), refresh } });
    expect(r).toEqual({ ran: true, sent: 2, unprocessed: 0, refreshed: true });
    expect(sent).toEqual(['/maintenance/m1/complete', '/faults/f1/complete']);
    expect((await outbox.pendingSummary()).count).toBe(0);
  });

  it('bekleyen kayıt yoksa gönderim denenmez; paketi olmayan kişide (ofis, müşteri) paket istenmez', async () => {
    const flush = vi.fn(async () => flushResult());
    const refresh = vi.fn(async () => 'UPDATED' as const);
    const r = await runBackgroundWork({ hasSession: async () => true, outbox: { pendingSummary: async () => ({ count: 0 }), flush }, sync: { getPackage: async () => null, refresh } });
    expect(r).toEqual({ ran: true, sent: 0, unprocessed: 0, refreshed: false });
    expect(flush).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('zorla gönderim yapılmaz (artan bekleme arka planda da geçerli); oturum silindiyse paket istenmez', async () => {
    const flush = vi.fn(async (_o?: { force?: boolean }) => flushResult({ wiped: true, stopped: 'WIPE' }));
    const refresh = vi.fn(async () => 'UPDATED' as const);
    await runBackgroundWork({ hasSession: async () => true, outbox: { pendingSummary: async () => ({ count: 1 }), flush }, sync: { getPackage: async () => ({}), refresh } });
    expect(flush).toHaveBeenCalledWith();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('çekim yoksa hata fırlatmaz', async () => {
    const r = await runBackgroundWork({
      hasSession: async () => true,
      outbox: { pendingSummary: async () => ({ count: 0 }), flush: async () => flushResult() },
      sync: { getPackage: async () => ({}), refresh: async () => Promise.reject(new Error('x')) },
    });
    expect(r.refreshed).toBe(false);
  });
});

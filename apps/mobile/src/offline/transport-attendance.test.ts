import { describe, expect, it } from 'vitest';
import { json, makeApi } from '../test/fakes';
import { ApiOutboxTransport } from './transport';
import type { OutboxItem } from './types';

const base = { seq: 1, createdAt: '2026-12-19T05:00:00Z', attempts: 0, status: 'PENDING', nextAttemptAt: null, lastErrorStatus: null, lastErrorCode: null, ambiguous: false, reported: false, sentAt: null, refType: null, refId: null, multipart: false, files: [], label: '', method: 'POST' } as const;

describe('Kuyruk köprüsü: mesai kaydı', () => {
  it('mesai kaydına gönderim anı (sentAt) eklenir, diğer kayıtlara eklenmez', async () => {
    const { api, calls } = makeApi(() => json(200, {}));
    api.setAccessToken('A');
    const t = new ApiOutboxTransport(api, async () => undefined, async () => null);
    const att = { ...base, clientId: 'a', action: 'ATTENDANCE', path: '/attendance/events', body: { clientId: 'a', kind: 'CHECK_IN', at: '2026-12-19T05:00:00Z', location: null } } as unknown as OutboxItem;
    const pay = { ...base, clientId: 'b', action: 'PAYMENT_FIELD', path: '/payments', body: { clientId: 'b', amount: '10.00' } } as unknown as OutboxItem;
    expect((await t.send(att)).status).toBe(200);
    expect((await t.send(pay)).status).toBe(200);
    const [a, p] = calls.filter((c) => c.method === 'POST');
    expect(a!.body).toMatchObject({ kind: 'CHECK_IN', at: '2026-12-19T05:00:00Z' });
    expect(typeof (a!.body as { sentAt?: unknown }).sentAt).toBe('string');
    expect(p!.body).toEqual({ clientId: 'b', amount: '10.00' });
  });
});

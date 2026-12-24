import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/ids', () => ({ newClientId: () => '00000000-0000-7000-8000-0000000000ff', newUuid: () => '00000000-0000-4000-8000-0000000000ff' }));

import { MemoryDb } from '../offline/memory-db';
import { MemoryFileStore } from '../offline/memory-files';
import { Outbox, type TransportResponse } from '../offline/outbox';
import type { OutboxItem } from '../offline/types';
import { answerInspection, markCustomerTask, workOrderExtraWork, workOrderUsage } from './actions';
import { draftHasWork } from './logout-risk';
import type { SyncInspection } from './types';
import { customerTasksWithQueue, inspectionCounts, inspectionRows } from './work-order';
import { emptyWorkOrderDraft, loadWorkOrderDraft, saveWorkOrderDraft, workOrderDraftKey } from './work-order-draft';

function setup(reply: (i: OutboxItem) => TransportResponse) {
  const db = new MemoryDb();
  const sent: OutboxItem[] = [];
  const reported: OutboxItem[] = [];
  let now = new Date('2026-12-24T08:00:00Z').getTime();
  const outbox = new Outbox({
    db,
    files: new MemoryFileStore(),
    now: () => new Date((now += 60_000)),
    transport: {
      send: async (i) => (sent.push(i), reply(i)),
      reportUnprocessed: async (i) => (reported.push(i), 'OK'),
    },
  });
  return { db, outbox, sent, reported };
}
const op = (clientId: string) => ({ workOrderId: 'w1', clientId, label: 'MNT-1' });
const ins: SyncInspection = {
  elevatorId: 'e1',
  driveType: 'HYDRAULIC',
  items: [
    { id: 'a', section: 'common', title: 'A', unit: null, result: 'OK', value: '' },
    { id: 'b', section: 'common', title: 'B', unit: 'm/s', result: null, value: '' },
    { id: 'c', section: 'HYDRAULIC', title: 'C', unit: null, result: null, value: '' },
  ],
};

describe('mobil-06 — iş emrinin yeni kayıtları kuyruktan gider', () => {
  it('uç, yöntem ve gövde web ile aynı; kimlik gövdede', async () => {
    const { outbox } = setup(() => ({ status: 201, code: null }));
    const task = await markCustomerTask(outbox, op('c1'), 't1', 'DONE');
    const answers = await answerInspection(outbox, op('c2'), { a: { result: 'NOT_OK', value: '' } });
    const usage = await workOrderUsage(outbox, op('c3'), [{ materialId: 'm1', name: 'Halat', quantity: 2, unit: null }, { name: ' ', quantity: 1 }]);
    const extra = await workOrderExtraWork(outbox, op('c4'), ' Kapı değişmeli ', []);
    expect([task, answers, usage, extra].map((o) => `${o.method} ${o.path}`)).toEqual([
      'POST /work-orders/w1/customer-tasks/t1/mark',
      'PUT /work-orders/w1/inspection',
      'POST /work-orders/w1/usage',
      'POST /work-orders/w1/extra-work',
    ]);
    expect([task, answers, usage, extra].map((o) => (o.body as { clientId: string }).clientId)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(usage.body).toMatchObject({ parts: [{ materialId: 'm1', name: 'Halat', quantity: 2, unit: null }] });
    expect(extra).toMatchObject({ multipart: true, body: { text: 'Kapı değişmeli' } });
  });

  it('yanıt kaybolursa aynı kimlikle yeniden gider; reddedilen malzeme kaydı ofise iletilir', async () => {
    let n = 0;
    const { outbox, sent, reported } = setup(() => (n++ === 0 ? { status: null, code: null } : { status: 409, code: 'WORK_ORDER_STATUS' }));
    await workOrderUsage(outbox, op('u1'), [{ name: 'Kablo', quantity: 1 }]);
    await outbox.flush();
    await outbox.flush({ force: true });
    expect(sent.map((i) => i.clientId)).toEqual(['u1', 'u1']);
    expect(reported.map((i) => i.clientId)).toEqual(['u1']);
  });

  it('bekleyen işaret hemen görünür; reddedilen görünmez; sonradan okunan sunucu verisi geçerlidir', async () => {
    const { outbox } = setup(() => ({ status: 201, code: null }));
    const tasks = [{ id: 't1', title: 'Elektrik', status: 'PENDING' as const }];
    await markCustomerTask(outbox, op('c1'), 't1', 'DONE');
    await answerInspection(outbox, op('c2'), { b: { result: 'OK', value: '0,5' } });
    const early = '2026-12-24T07:00:00Z';
    expect(customerTasksWithQueue(tasks, await outbox.list(), early)[0]).toMatchObject({ status: 'DONE', waiting: true });
    const rows = inspectionRows(ins, await outbox.list(), early, { c: { result: 'NOT_OK', value: '' } });
    expect(rows.map((r) => [r.id, r.result, r.waiting, r.unsaved])).toEqual([['a', 'OK', false, false], ['b', 'OK', true, false], ['c', 'NOT_OK', false, true]]);
    expect(inspectionCounts(rows)).toEqual({ ok: 2, notOk: 1, unanswered: 0 });
    await outbox.flush();
    const sent = await outbox.list();
    expect(customerTasksWithQueue(tasks, sent, early)[0]).toMatchObject({ status: 'DONE', waiting: false });
    expect(customerTasksWithQueue(tasks, sent, '2026-12-25T00:00:00Z')[0]!.status).toBe('PENDING');
    const rejected = sent.map((o) => ({ ...o, status: 'UNPROCESSED' as const }));
    expect(inspectionRows(ins, rejected, early, {})[1]!.result).toBeNull();
  });

  it('kaydedilmemiş girdiler telefonda saklanır, çıkış uyarısı sayar; boşsa saklanmaz', async () => {
    const db = new MemoryDb();
    const d = { ...emptyWorkOrderDraft(), answers: { a: { result: 'OK' as const, value: '' } } };
    await saveWorkOrderDraft(db, 'w1', d);
    expect(await loadWorkOrderDraft(db, 'w1')).toEqual(d);
    expect(draftHasWork(workOrderDraftKey('w1'), (await db.getMeta(workOrderDraftKey('w1')))!)).toBe(true);
    await saveWorkOrderDraft(db, 'w1', emptyWorkOrderDraft());
    expect(await db.getMeta(workOrderDraftKey('w1'))).toBeNull();
  });
});

import { deliverSchema } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import { completeState, deliverBody, deliverProblems, requiredStepsLeft, workOrderFromLive, type DeliverDraft, type WorkOrderLive } from './work-order';

const draft = (p: Partial<DeliverDraft> = {}): DeliverDraft => ({ clientId: '019b0000-0000-7000-8000-000000000001', receiverName: 'Ali Veli', managerInformed: true, signed: true, missingReason: '', warrantyMonths: '24', note: '', ...p });

describe('iş emri teslimi (mobil-06)', () => {
  it('teslim alan, yönetici bilgilendirildi, imza ya da gerekçe ve garanti ayı gerekir', () => {
    expect(deliverProblems(draft())).toEqual([]);
    expect(deliverProblems(draft({ receiverName: 'A' }))).toEqual(['receiver']);
    expect(deliverProblems(draft({ managerInformed: false }))).toEqual(['manager']);
    expect(deliverProblems(draft({ signed: false }))).toEqual(['signature']);
    expect(deliverProblems(draft({ signed: false, missingReason: 'yönetici yoktu' }))).toEqual([]);
    expect(deliverProblems(draft({ warrantyMonths: '121' }))).toEqual(['warranty']);
    expect(deliverProblems(draft({ warrantyMonths: '' }))).toEqual(['warranty']);
  });

  it('gövde sunucunun teslim şemasından (web ile aynı) geçer; imza varsa gerekçe gitmez', () => {
    const body = deliverBody(draft({ missingReason: 'eski gerekçe', note: '  temiz teslim ' }), '2026-12-24T10:00:00.000Z');
    const parsed = deliverSchema.parse(body);
    expect(parsed).toMatchObject({ receiverName: 'Ali Veli', managerInformed: true, signatureMissingReason: '', warrantyMonths: 24, note: 'temiz teslim', clientId: draft().clientId });
    expect(deliverSchema.parse(deliverBody(draft({ signed: false, missingReason: ' yönetici yoktu ' }), '2026-12-24T10:00:00.000Z')).signatureMissingReason).toBe('yönetici yoktu');
  });

  it('kalan zorunlu adım sayısı', () => {
    expect(requiredStepsLeft([{ required: true, status: 'TODO' }, { required: true, status: 'DONE' }, { required: false, status: 'TODO' }, { required: true, status: 'NOT_NEEDED' }])).toBe(1);
  });

  it('"İşi tamamla": çekim, yetki, süren iş ve boş kuyruk gerekir', () => {
    const live = { status: 'IN_PROGRESS', permissions: { field: true, deliver: true } };
    expect(completeState({ online: false, live, pendingForOrder: 0 })).toBe('OFFLINE');
    expect(completeState({ online: true, live: null, pendingForOrder: 0 })).toBe('HIDDEN');
    expect(completeState({ online: true, live: { ...live, permissions: { field: true, deliver: false } }, pendingForOrder: 0 })).toBe('HIDDEN');
    expect(completeState({ online: true, live: { ...live, status: 'COMPLETED' }, pendingForOrder: 0 })).toBe('HIDDEN');
    expect(completeState({ online: true, live, pendingForOrder: 2 })).toBe('SYNC_FIRST');
    expect(completeState({ online: true, live, pendingForOrder: 0 })).toBe('READY');
  });

  it('tamamlanan iş emri paketten çıkınca ekran sunucudaki ayrıntıyla çizilir (teslim tamamlamadan SONRA yapılır)', () => {
    const live: WorkOrderLive = {
      id: 'w1', number: 'IE-2026-0007', type: 'REVISION', title: 'Kapı revizyonu', status: 'COMPLETED', startedAt: '2026-12-20T08:00:00Z',
      permissions: { field: true, deliver: true },
      building: { id: 'b1', name: 'Gül Apt.', address: 'Cad. 1', district: 'Kadıköy', city: 'İstanbul', latitude: '40.99', longitude: '29.02', managerName: 'Ayşe', managerPhone: '+905320000000' },
      elevators: [{ id: 'e1', code: 'AL-00001' }],
      steps: [{ id: 's1', position: 1, title: 'Söküm', required: true, status: 'DONE', elevatorId: null }],
      stepCounts: { required: 1, requiredDone: 1 },
      delivery: null,
    };
    const r = workOrderFromLive(live);
    expect(r.order).toMatchObject({ id: 'w1', number: 'IE-2026-0007', status: 'COMPLETED', buildingId: 'b1', elevatorIds: ['e1'], startedAt: '2026-12-20T08:00:00Z' });
    expect(r.order.steps).toEqual([{ id: 's1', position: 1, title: 'Söküm', required: true, status: 'DONE', elevatorId: null, doneAt: null }]);
    expect(r.building).toMatchObject({ name: 'Gül Apt.', latitude: 40.99, longitude: 29.02, managerName: 'Ayşe' });
  });
});

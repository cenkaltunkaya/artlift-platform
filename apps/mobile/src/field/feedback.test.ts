import { describe, expect, it } from 'vitest';
import type { OutboxItem, OutboxStatus } from '../offline/types';
import { awaitSubmit, latestRejection, rejectionMessage, supersededByLater } from './feedback';
import { withLocalProgress } from './local-state';
import type { FieldPackage } from './types';

let seq = 0;
const ob = (p: Partial<OutboxItem> & { action: OutboxItem['action']; refId: string; status: OutboxStatus }): OutboxItem => ({
  clientId: `c${++seq}`,
  seq,
  method: 'POST',
  path: '/x',
  body: {},
  multipart: false,
  files: [],
  label: 'L',
  refType: 'MAINTENANCE',
  createdAt: '2026-12-18T08:00:00.000Z',
  attempts: 1,
  nextAttemptAt: null,
  lastErrorStatus: null,
  lastErrorCode: null,
  ambiguous: false,
  reported: false,
  sentAt: null,
  ...p,
});

describe('ret sebebi', () => {
  it('sunucunun metin anahtarı ve parametreleri kullanılır (uzaklık mesajı)', () => {
    expect(rejectionMessage({ lastErrorCode: 'LOCATION_TOO_FAR', lastErrorMessageKey: 'errors.location_too_far', lastErrorMeta: { distance: 7300, radius: 150, nested: { a: 1 } } })).toEqual({
      key: 'errors.location_too_far',
      params: { distance: 7300, radius: 150 },
    });
  });
  it('eski kayıtta yalnız kod varsa koddan anahtar türetilir; hiçbiri yoksa genel metin', () => {
    expect(rejectionMessage({ lastErrorCode: 'QR_REQUIRED', lastErrorMessageKey: null, lastErrorMeta: null }).key).toBe('errors.qr_required');
    expect(rejectionMessage({ lastErrorCode: null }).key).toBe('errors.bad_request');
    expect(rejectionMessage({ lastErrorCode: 'x y', lastErrorMessageKey: 'mobile.evil' }).key).toBe('errors.bad_request');
  });
});

describe('kayda ait son ret', () => {
  it('aynı işlem sonradan yeniden gönderildiyse eski ret gösterilmez', () => {
    const a = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'UNPROCESSED', path: '/maintenance/start' });
    expect(latestRejection([a], 'm1')?.clientId).toBe(a.clientId);
    const b = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'SENT', path: '/maintenance/start' });
    expect(latestRejection([a, b], 'm1')).toBeNull();
  });
  it('başka kaydın reddi ve istenmeyen işlem türleri sayılmaz', () => {
    const a = ob({ action: 'MAINTENANCE_START', refId: 'm2', status: 'UNPROCESSED' });
    const c = ob({ action: 'FAULT_PART_REQUEST', refId: 'f1', status: 'UNPROCESSED' });
    expect(latestRejection([a, c], 'm1')).toBeNull();
    expect(latestRejection([c], 'f1', ['FAULT_ARRIVE'])).toBeNull();
    expect(latestRejection([c], 'f1')?.clientId).toBe(c.clientId);
  });
});

describe('gönderim sonucu bekleme (form çıkışı)', () => {
  const store = (status: OutboxStatus, attempts = 1) => {
    const it = ob({ action: 'MAINTENANCE_COMPLETE', refId: 'm1', status: 'PENDING', attempts: 0 });
    let flushes = 0;
    return {
      it,
      flushes: () => flushes,
      reader: { get: async () => it },
      flush: async () => {
        flushes++;
        Object.assign(it, { status, attempts });
      },
    };
  };
  it('sunucu kabul ederse SENT, reddederse UNPROCESSED döner', async () => {
    const s = store('SENT');
    expect((await awaitSubmit(s.reader, s.it.clientId, s.flush)).kind).toBe('SENT');
    const r = store('UNPROCESSED');
    const res = await awaitSubmit(r.reader, r.it.clientId, r.flush);
    expect(res.kind).toBe('UNPROCESSED');
    expect(res.item?.clientId).toBe(r.it.clientId);
  });
  it('çekim yoksa (denendi, gitmedi) telefonda bekliyor döner ve tek tur dener', async () => {
    const s = store('PENDING', 1);
    expect((await awaitSubmit(s.reader, s.it.clientId, s.flush)).kind).toBe('QUEUED');
    expect(s.flushes()).toBe(1);
  });
  it('önceki tur kaydı kapsamadıysa bir tur daha dener, en çok iki tur', async () => {
    const s = store('PENDING', 0);
    expect((await awaitSubmit(s.reader, s.it.clientId, s.flush)).kind).toBe('QUEUED');
    expect(s.flushes()).toBe(2);
  });
  it('gönderim uzun sürerse süre dolunca bekletmeden döner', async () => {
    const it = ob({ action: 'MAINTENANCE_COMPLETE', refId: 'm1', status: 'SENDING', attempts: 0 });
    const t0 = Date.now();
    const r = await awaitSubmit({ get: async () => it }, it.clientId, () => new Promise(() => undefined), 30);
    expect(r.kind).toBe('QUEUED');
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});

describe('Bugün listesinin yerel güncellenmesi', () => {
  const pkg = (): FieldPackage =>
    ({
      generatedAt: '2026-12-18T07:00:00.000Z',
      maintenances: [
        { id: 'm1', elevatorId: 'e1', period: '2026-12', status: 'IN_PROGRESS', startedAt: null, completedAt: null, performedByMe: true },
        { id: 'm2', elevatorId: 'e2', period: '2026-12', status: 'PLANNED', startedAt: null, completedAt: null, performedByMe: false },
      ],
      faults: [
        { id: 'f1', number: 'AR-1', elevatorId: 'e1', status: 'IN_PROGRESS', trapped: false, description: '', source: 'X', outOfHours: false, createdAt: '', assignedAt: null, departedAt: null, arrivedAt: null, leftSiteAt: null, awaitingParts: false },
        { id: 'f2', number: 'AR-2', elevatorId: 'e2', status: 'ASSIGNED', trapped: false, description: '', source: 'X', outOfHours: false, createdAt: '', assignedAt: null, departedAt: null, arrivedAt: null, leftSiteAt: null, awaitingParts: false },
      ],
    }) as unknown as FieldPackage;

  it('tamamlanan bakım kuyrukta beklerken de "tamamlandı" görünür (gönderiliyor işaretiyle)', () => {
    const r = withLocalProgress(pkg(), [ob({ action: 'MAINTENANCE_COMPLETE', refId: 'm1', status: 'PENDING' })]);
    expect(r.maintenances[0]).toMatchObject({ id: 'm1', status: 'COMPLETED', localPending: true });
    expect(r.maintenances[1]).toMatchObject({ status: 'PLANNED', localPending: false });
  });
  it('gönderilen arıza kapatma listeden düşer; bekleyende "kapatılıyor" işareti olur', () => {
    const sent = withLocalProgress(pkg(), [ob({ action: 'FAULT_COMPLETE', refId: 'f1', status: 'SENT', sentAt: '2026-12-18T08:00:00.000Z' })]);
    expect(sent.faults.map((f) => f.id)).toEqual(['f2']);
    const pending = withLocalProgress(pkg(), [ob({ action: 'FAULT_COMPLETE', refId: 'f1', status: 'PENDING' })]);
    expect(pending.faults[0]).toMatchObject({ id: 'f1', closing: true, localPending: true });
  });
  it('paket gönderimden sonra üretildiyse sunucu durumu esas alınır; reddedilen işlem uygulanmaz', () => {
    const p = { ...pkg(), generatedAt: '2026-12-18T09:00:00.000Z' };
    const r = withLocalProgress(p, [
      ob({ action: 'FAULT_COMPLETE', refId: 'f1', status: 'SENT', sentAt: '2026-12-18T08:00:00.000Z' }),
      ob({ action: 'MAINTENANCE_START', refId: 'm2', status: 'UNPROCESSED' }),
    ]);
    expect(r.faults.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(r.maintenances[1]!.status).toBe('PLANNED');
  });
  it('yola çıkış ve varış bekleyen kayıtla hemen yansır', () => {
    const r = withLocalProgress(pkg(), [
      ob({ action: 'OTHER', refId: 'f2', status: 'PENDING', path: '/faults/f2/depart', createdAt: '2026-12-18T08:05:00.000Z' }),
      ob({ action: 'FAULT_ARRIVE', refId: 'f2', status: 'SENDING', path: '/faults/arrive' }),
    ]);
    expect(r.faults[1]).toMatchObject({ departedAt: '2026-12-18T08:05:00.000Z', status: 'IN_PROGRESS' });
  });
  it('"Gördüm" bekleyen kayıtla hemen görülmüş sayılır; yola çıkış da görülmüş sayar', () => {
    const r = withLocalProgress(pkg(), [ob({ action: 'OTHER', refId: 'f2', status: 'PENDING', path: '/faults/f2/seen', createdAt: '2026-12-18T08:02:00.000Z' })]);
    expect(r.faults[1]).toMatchObject({ seenAt: '2026-12-18T08:02:00.000Z', departedAt: null, status: 'ASSIGNED' });
    const d = withLocalProgress(pkg(), [ob({ action: 'OTHER', refId: 'f2', status: 'PENDING', path: '/faults/f2/depart', createdAt: '2026-12-18T08:05:00.000Z' })]);
    expect(d.faults[1]).toMatchObject({ seenAt: '2026-12-18T08:05:00.000Z', departedAt: '2026-12-18T08:05:00.000Z' });
  });
});

describe('Ar-Ge tur 6 kalanları: kural reddi açıklaması', () => {
  it('kodun "ne yapmalı" anahtarı ve parametreleri', async () => {
    const { ruleHintMessage } = await import('./feedback');
    expect(ruleHintMessage({ lastErrorCode: 'ANOTHER_FAULT_IN_PROGRESS', lastErrorMeta: { number: 'AR-2026-0009', faultId: 'x', nested: { a: 1 } } })).toEqual({
      key: 'mobile.field.ruleHint.ANOTHER_FAULT_IN_PROGRESS',
      fallback: 'mobile.field.ruleHint.default',
      params: { number: 'AR-2026-0009', faultId: 'x' },
    });
    expect(ruleHintMessage({ lastErrorCode: null, lastErrorMeta: null }).key).toBe('mobile.field.ruleHint.default');
  });
});

describe('yeniden gönder gereksiz mi (24.12.2026)', () => {
  it('aynı işlem sonradan yeniden kuyruğa girip reddedilmediyse eski ret yeniden gönderilmez', () => {
    const old = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'UNPROCESSED', path: '/maintenance/start' });
    expect(supersededByLater([old], old)).toBe(false);
    const again = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'SENT', path: '/maintenance/start' });
    expect(supersededByLater([old, again], old)).toBe(true);
    expect(supersededByLater([old, again], again)).toBe(false);
  });

  it('başka kayıt, başka işlem ya da yine reddedilmiş deneme sayılmaz', () => {
    const old = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'UNPROCESSED', path: '/maintenance/start' });
    const other = ob({ action: 'MAINTENANCE_START', refId: 'm2', status: 'SENT', path: '/maintenance/start' });
    const complete = ob({ action: 'MAINTENANCE_COMPLETE', refId: 'm1', status: 'PENDING', path: '/maintenance/m1/complete' });
    const rejected = ob({ action: 'MAINTENANCE_START', refId: 'm1', status: 'UNPROCESSED', path: '/maintenance/start' });
    expect(supersededByLater([old, other, complete, rejected], old)).toBe(false);
  });
});

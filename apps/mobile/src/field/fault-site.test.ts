import { describe, expect, it } from 'vitest';
import type { OutboxItem, OutboxStatus } from '../offline/types';
import { closedLocally, effectiveOps, faultContacts, hasOpenPartRequest, hasPendingApproval, onSiteElsewhere, partsRejected } from './fault-site';
import type { SyncFault, SyncPartRequest } from './types';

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
  refType: 'FAULT',
  createdAt: '2026-12-19T08:00:00.000Z',
  attempts: 0,
  nextAttemptAt: null,
  lastErrorStatus: null,
  lastErrorCode: null,
  ambiguous: false,
  reported: false,
  sentAt: null,
  ...p,
});

const fault = (p: Partial<SyncFault> & { id: string; number: string }): SyncFault => ({
  elevatorId: 'e',
  status: 'ASSIGNED',
  trapped: false,
  description: '',
  source: 'OFFICE',
  outOfHours: false,
  createdAt: '2026-12-19T07:00:00.000Z',
  assignedAt: null,
  departedAt: null,
  arrivedAt: null,
  leftSiteAt: null,
  awaitingParts: false,
  ...p,
});
const req = (status: SyncPartRequest['status'], id = `r-${status}`): SyncPartRequest => ({ id, status, requestedAt: '2026-12-19T07:30:00.000Z', requestedByMe: true, lines: [{ name: 'Keçe', quantity: 1, unit: null }] });
const GEN = '2026-12-19T09:00:00.000Z';

describe('arızada aranacak kişi', () => {
  const b = { managerName: 'Ceren', managerPhone: '+905329998877' };
  it('bildiren telefonuyla varsa yalnız o, okunaklı biçimde', () => {
    expect(faultContacts({ reporterName: 'Kemal Öztürk', reporterPhone: '+905324103001' }, b)).toEqual([{ role: 'REPORTER', name: 'Kemal Öztürk', phone: '+905324103001', phoneText: '+90 532 410 30 01' }]);
  });
  it('bildirenin telefonu yoksa ad görünür, aranacak kişi bina yöneticisi', () => {
    expect(faultContacts({ reporterName: 'Kapıcı', reporterPhone: null }, b).map((c) => c.role)).toEqual(['REPORTER', 'MANAGER']);
  });
  it('bildiren yoksa (usta açtı / eski sunucu) bina yöneticisi; o da yoksa boş', () => {
    expect(faultContacts({ reporterName: '', reporterPhone: null }, b)).toEqual([{ role: 'MANAGER', name: 'Ceren', phone: '+905329998877', phoneText: '+90 532 999 88 77' }]);
    expect(faultContacts({}, { managerName: null, managerPhone: null })).toEqual([]);
  });
});

describe('başka arızada sahada', () => {
  it('sunucuya göre sahada olan başka arıza: parça talebi yoksa kapatılmalı', () => {
    const pkg = { generatedAt: GEN, faults: [fault({ id: 'a', number: 'AR-2026-0009', status: 'IN_PROGRESS' }), fault({ id: 'b', number: 'AR-2026-0013' })] };
    expect(onSiteElsewhere(pkg, [], 'b')).toEqual({ id: 'a', number: 'AR-2026-0009', canLeave: false });
    // Aynı arızanın kendisi sayılmaz.
    expect(onSiteElsewhere(pkg, [], 'a')).toBeNull();
  });
  it('açık parça talebi (sunucu veya kuyruk) varsa "Sonra döneceğim" basılabilir', () => {
    const a = fault({ id: 'a', number: 'AR-1', status: 'IN_PROGRESS', partRequests: [req('QUOTED')] });
    expect(onSiteElsewhere({ generatedAt: GEN, faults: [a] }, [], 'b')?.canLeave).toBe(true);
    const a2 = fault({ id: 'a', number: 'AR-1', status: 'IN_PROGRESS', partRequests: [req('REJECTED')] });
    expect(onSiteElsewhere({ generatedAt: GEN, faults: [a2] }, [], 'b')?.canLeave).toBe(false);
    const queued = ob({ action: 'FAULT_PART_REQUEST', refId: 'a', status: 'PENDING' });
    expect(onSiteElsewhere({ generatedAt: GEN, faults: [a2] }, [queued], 'b')?.canLeave).toBe(true);
  });
  it('kuyruktaki varış sahaya sokar; sonra gelen "Sonra döneceğim" veya kapatma çıkarır', () => {
    const pkg = { generatedAt: GEN, faults: [fault({ id: 'a', number: 'AR-1' })] };
    const arrive = ob({ action: 'FAULT_ARRIVE', refId: 'a', status: 'PENDING' });
    expect(onSiteElsewhere(pkg, [arrive], 'b')?.id).toBe('a');
    const leave = ob({ action: 'OTHER', refId: 'a', status: 'PENDING', path: '/faults/a/leave-site' });
    expect(onSiteElsewhere(pkg, [arrive, leave], 'b')).toBeNull();
    const close = ob({ action: 'FAULT_COMPLETE', refId: 'a', status: 'SENDING' });
    expect(onSiteElsewhere(pkg, [arrive, close], 'b')).toBeNull();
  });
  it('işlenemeyen ve paketten önce gönderilmiş kayıtlar hesaba katılmaz', () => {
    const pkg = { generatedAt: GEN, faults: [fault({ id: 'a', number: 'AR-1', status: 'IN_PROGRESS' })] };
    const oldLeave = ob({ action: 'OTHER', refId: 'a', status: 'SENT', sentAt: '2026-12-19T08:30:00.000Z', path: '/faults/a/leave-site' });
    const rejected = ob({ action: 'FAULT_COMPLETE', refId: 'a', status: 'UNPROCESSED' });
    expect(onSiteElsewhere(pkg, [oldLeave, rejected], 'b')?.id).toBe('a');
    expect(effectiveOps([oldLeave, rejected], GEN)).toEqual([]);
    const newLeave = { ...oldLeave, sentAt: '2026-12-19T09:30:00.000Z' };
    expect(onSiteElsewhere(pkg, [newLeave], 'b')).toBeNull();
  });
});

describe('parça talebi durumu', () => {
  it('geri çekme kuyruktaysa talep açık sayılmaz', () => {
    const f = fault({ id: 'a', number: 'AR-1', partRequests: [req('AWAITING_PRICE', 'r1')] });
    expect(hasOpenPartRequest(f, [])).toBe(true);
    expect(hasPendingApproval(f, [])).toBe(true);
    const w = ob({ action: 'OTHER', refId: 'a', status: 'PENDING', path: '/fault-part-requests/r1/withdraw' });
    expect(hasOpenPartRequest(f, [w])).toBe(false);
  });
  it('onaylanan talep açık ama onay beklemiyor; eski paket rozetle karar verir', () => {
    const f = fault({ id: 'a', number: 'AR-1', partRequests: [req('APPROVED')] });
    expect(hasOpenPartRequest(f, [])).toBe(true);
    expect(hasPendingApproval(f, [])).toBe(false);
    expect(hasOpenPartRequest(fault({ id: 'a', number: 'AR-1', awaitingParts: true }), [])).toBe(true);
  });
  it('reddedildi ve onaylı yoksa not zorunlu', () => {
    expect(partsRejected({ partRequests: [req('REJECTED')] })).toBe(true);
    expect(partsRejected({ partRequests: [req('REJECTED'), req('APPROVED')] })).toBe(false);
    expect(partsRejected({})).toBe(false);
  });
});

describe('kapatılan arıza', () => {
  it('gönderilmiş veya bekleyen kapatma "kapatıldı" gösterir; işlenemeyen göstermez', () => {
    expect(closedLocally([ob({ action: 'FAULT_COMPLETE', refId: 'a', status: 'SENT', label: 'AR-2026-0013' })], 'a')).toEqual({ number: 'AR-2026-0013', sent: true });
    expect(closedLocally([ob({ action: 'FAULT_COMPLETE', refId: 'a', status: 'PENDING', label: 'AR-2026-0013' })], 'a')).toEqual({ number: 'AR-2026-0013', sent: false });
    expect(closedLocally([ob({ action: 'FAULT_COMPLETE', refId: 'a', status: 'UNPROCESSED', label: 'AR-2026-0013' })], 'a')).toBeNull();
    expect(closedLocally([], 'a')).toBeNull();
  });
});

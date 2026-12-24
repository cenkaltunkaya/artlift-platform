import { describe, expect, it } from 'vitest';
import { MemoryDb } from '../offline/memory-db';
import type { OutboxItem } from '../offline/types';
import { draftHasWork, hasLogoutRisk, logoutRisk, outboxRisk } from './logout-risk';

const emptyCollectDraft = (clientId: string) => ({ amount: '', method: 'CASH', payerName: '', chequeNo: '', dueOn: '', bank: '', clientId });
// Ekranların yazdığı boş taslakla aynı biçim (`drafts.ts` emptyDraft; o modül yerel kimlik üreticisine bağlı).
const emptyDraft = () => ({ clientId: 'c', answers: {}, faultyItems: [], runState: null, cause: null, parts: [], note: '', photos: [], signerName: '', signature: null, signatureMissingReason: '', managerInformed: false, closeWithPendingParts: false });
const saveDraft = (db: MemoryDb, kind: string, id: string, d: unknown) => db.setMeta(`draft:${kind}:${id}`, JSON.stringify(d));
const ob = (status: OutboxItem['status'], extra: Partial<OutboxItem> = {}) => ({ status, reported: false, ruleRejected: false, ...extra }) as OutboxItem;

describe('çıkışta silinecek emek (mobil-05)', () => {
  it('ekran açılınca yazılan boş taslak sayılmaz', () => {
    expect(draftHasWork('draft:maintenance:m1', JSON.stringify(emptyDraft()))).toBe(false);
    expect(draftHasWork('draft:payment:c1', JSON.stringify(emptyCollectDraft('x')))).toBe(false);
    expect(draftHasWork('draft:fault:f1', '{bozuk')).toBe(false);
  });

  it('işaretlenen madde, not, fotoğraf, imza ya da tutar varsa taslak sayılır', () => {
    const d = emptyDraft();
    expect(draftHasWork('draft:maintenance:m1', JSON.stringify({ ...d, answers: { a1: 'OK' } }))).toBe(true);
    expect(draftHasWork('draft:fault:f1', JSON.stringify({ ...d, note: 'kapı kilidi' }))).toBe(true);
    expect(draftHasWork('draft:fault:f1', JSON.stringify({ ...d, runState: 'RUNNING' }))).toBe(true);
    expect(draftHasWork('draft:fault:f1', JSON.stringify({ ...d, photos: [{ field: 'photos', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg' }] }))).toBe(true);
    expect(draftHasWork('draft:fault:f1', JSON.stringify({ ...d, signature: { width: 10, height: 10, strokes: [[{ x: 1, y: 1 }, { x: 2, y: 2 }]] } }))).toBe(true);
    expect(draftHasWork('draft:fault:f1', JSON.stringify({ ...d, signature: { width: 10, height: 10, strokes: [] } }))).toBe(false);
    expect(draftHasWork('draft:payment:c1', JSON.stringify({ ...emptyCollectDraft('x'), amount: '1500,00' }))).toBe(true);
  });

  it('bekleyen ve ofise iletilememiş kayıtlar ayrı sayılır; iletilmiş, kural reddi ve gönderilmiş kayıt sayılmaz', () => {
    expect(
      outboxRisk([ob('PENDING'), ob('SENDING'), ob('SENT'), ob('UNPROCESSED'), ob('UNPROCESSED', { reported: true }), ob('UNPROCESSED', { ruleRejected: true })]),
    ).toEqual({ pending: 2, unreported: 1 });
  });

  it('telefondaki taslaklar ve kuyruk birlikte sayılır', async () => {
    const db = new MemoryDb();
    await saveDraft(db, 'maintenance', 'm1', emptyDraft());
    await saveDraft(db, 'maintenance', 'm2', { ...emptyDraft(), note: 'yağ eklendi' });
    await saveDraft(db, 'fault', 'f1', { ...emptyDraft(), cause: 'USER_ERROR' as never });
    await db.setMeta('field.package', '{}');
    const r = await logoutRisk(db, { list: async () => [ob('PENDING'), ob('UNPROCESSED')] });
    expect(r).toEqual({ pending: 1, unreported: 1, drafts: 2 });
    expect(hasLogoutRisk(r)).toBe(true);
    expect(hasLogoutRisk({ pending: 0, unreported: 0, drafts: 0 })).toBe(false);
  });
});

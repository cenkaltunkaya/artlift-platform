import type { Checklist } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import type { OutboxItem } from '../offline/types';
import {
  applyAnswers,
  changeQuantity,
  directionsUrl,
  formatPhone,
  completionProblems,
  groupProgress,
  initialClosed,
  pickNextMaintenance,
  partMatches,
  pickPart,
  qrMatches,
  restOk,
  withAbsentGroups,
  RESULT_ORDER,
  vehicleQty,
} from './maintenance-form';
import type { FieldPackage, SyncBuilding, SyncElevator, SyncMaintenance } from './types';

const checklist: Checklist = [
  { id: 'g1', title: 'Kabin', items: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] },
  { id: 'g2', title: 'Kuyu', items: [{ id: 'c', title: 'C' }] },
  { id: 'g3', title: 'Makine', items: [{ id: 'd', title: 'D' }, { id: 'e', title: 'E' }] },
] as Checklist;

describe('kontrol listesi grupları', () => {
  it('düğme sırası web ile aynı: uygun değil, uygun, yok', () => {
    expect(RESULT_ORDER).toEqual(['FAULT', 'OK', 'NA']);
  });

  it('grup sayacı ve uygun değil sayısı', () => {
    expect(groupProgress(checklist[0]!, { a: 'FAULT' })).toEqual({ done: 1, total: 2, faults: 1, full: false, allNa: false });
    expect(groupProgress(checklist[2]!, { d: 'NA', e: 'NA' }).allNa).toBe(true);
  });

  it('ilk açılışta yalnız ilk eksik grup açık', () => {
    expect([...initialClosed(checklist, {})].sort()).toEqual(['g2', 'g3']);
    expect([...initialClosed(checklist, { a: 'OK', b: 'OK' })].sort()).toEqual(['g1', 'g3']);
  });

  it('grup dolunca kapanır, sıradaki eksik grup açılır', () => {
    const closed = initialClosed(checklist, {});
    const r1 = applyAnswers(checklist, {}, closed, checklist[0]!, ['a'], 'OK');
    expect(r1.closed).toBe(closed); // henüz dolmadı
    const r2 = applyAnswers(checklist, r1.answers, r1.closed, checklist[0]!, ['b'], 'FAULT');
    expect(r2.closed.has('g1')).toBe(true);
    expect(r2.closed.has('g2')).toBe(false);
  });

  it('sonraki gruplar doluysa baştaki eksik grup açılır', () => {
    const a = { c: 'OK', d: 'OK', e: 'OK' } as const;
    const closed = new Set(['g1', 'g2']);
    const r = applyAnswers(checklist, a, closed, checklist[2]!, ['d'], 'FAULT');
    expect(r.closed).toBe(closed); // grup zaten doluydu, kapanma olmaz
    const r2 = applyAnswers(checklist, { c: 'OK', d: 'OK' }, new Set(['g1', 'g2']), checklist[2]!, ['e'], 'OK');
    expect(r2.closed.has('g1')).toBe(false);
    expect(r2.closed.has('g3')).toBe(true);
  });

  it('kalan maddeler uygun: işaretlenmişlere dokunmaz', () => {
    expect(restOk(checklist, { a: 'FAULT' })).toEqual({ a: 'FAULT', b: 'OK', c: 'OK', d: 'OK', e: 'OK' });
  });
});

describe('tamamlama denetimi (sunucu kuralıyla aynı)', () => {
  const all = restOk(checklist, {});
  const sig = { width: 300, height: 170, strokes: [[1, 1, 20, 20]] };
  it('eksik madde ve yönetici bilgisi', () => {
    expect(completionProblems(checklist, { answers: {}, managerInformed: false, signature: null, signerName: '' })).toEqual(['unanswered', 'manager']);
  });
  it('imza yoksa gerekçe zorunlu değil', () => {
    expect(completionProblems(checklist, { answers: all, managerInformed: true, signature: null, signerName: '' })).toEqual([]);
  });
  it('imza atıldıysa imzalayanın adı en az 2 harf', () => {
    expect(completionProblems(checklist, { answers: all, managerInformed: true, signature: sig, signerName: ' A ' })).toEqual(['signerName']);
    expect(completionProblems(checklist, { answers: all, managerInformed: true, signature: sig, signerName: 'Ali' })).toEqual([]);
  });
});

describe('QR eşleşmesi', () => {
  it('bağlantı veya kod, büyük/küçük harf fark etmez', () => {
    expect(qrMatches('https://artlift.app/q/al-00004', 'AL-00004')).toBe(true);
    expect(qrMatches('AL-00004', 'AL-00004')).toBe(true);
    expect(qrMatches('AL-00005', 'AL-00004')).toBe(false);
  });
});

describe('sıradaki bakım', () => {
  const el = (id: string, code: string, buildingId: string) => ({ id, code, name: code, buildingId }) as SyncElevator;
  const bl = (id: string, region: string) => ({ id, name: id, region }) as SyncBuilding;
  const m = (id: string, elevatorId: string, status: SyncMaintenance['status']) => ({ id, elevatorId, status }) as SyncMaintenance;
  const elevators = [el('e1', 'AL-00003', 'b2'), el('e2', 'AL-00001', 'b2'), el('e3', 'AL-00002', 'b1'), el('e4', 'AL-00009', 'b1')];
  const buildings = [bl('b1', 'Merkez'), bl('b2', 'Osmangazi')];
  const view = { elevator: (id: string) => elevators.find((x) => x.id === id), building: (id: string) => buildings.find((x) => x.id === id) };
  const pkg = {
    generatedAt: '2026-12-19T06:00:00.000Z',
    faults: [],
    maintenances: [m('cur', 'e4', 'IN_PROGRESS'), m('m1', 'e1', 'PLANNED'), m('m2', 'e2', 'PLANNED'), m('m3', 'e3', 'PLANNED'), m('m4', 'e4', 'COMPLETED')],
  } as unknown as FieldPackage;
  const ob = (refId: string, action: OutboxItem['action']): OutboxItem =>
    ({ clientId: refId + action, seq: 1, refId, action, status: 'PENDING', path: '/x', createdAt: '2026-12-19T07:00:00.000Z' }) as OutboxItem;

  it('bölge, sonra asansör kodu sırası; kendisi ve bitenler hariç', () => {
    expect(pickNextMaintenance(pkg, [], 'cur', view)).toMatchObject({ id: 'm3', remaining: 3 });
  });
  it('kuyrukta başlatılmış/tamamlanmış olan düşer', () => {
    expect(pickNextMaintenance(pkg, [ob('m3', 'MAINTENANCE_START')], 'cur', view)).toMatchObject({ id: 'm2', remaining: 2 });
  });
  it('kalmadıysa null', () => {
    const items = ['m1', 'm2', 'm3'].map((id) => ob(id, 'MAINTENANCE_COMPLETE'));
    expect(pickNextMaintenance(pkg, items, 'cur', view)).toBeNull();
  });
});

describe('parça miktarı', () => {
  const parts: { materialId: string | null; name: string; quantity: number }[] = [{ materialId: 'x', name: 'X', quantity: 1 }];
  it('aynı parça seçilince miktar artar', () => {
    expect(pickPart(parts, { materialId: 'x', name: 'X', quantity: 1 })).toEqual([{ materialId: 'x', name: 'X', quantity: 2 }]);
    expect(pickPart(parts, { materialId: null, name: 'Y', quantity: 1 })).toHaveLength(2);
  });
  it('0 olunca satır silinir, ondalık yuvarlanır', () => {
    expect(changeQuantity(parts, 0, 0)).toEqual([]);
    expect(changeQuantity(parts, 0, 1.23456)[0]!.quantity).toBe(1.235);
  });
  it('araçtaki adet', () => {
    expect(vehicleQty([{ materialId: 'x', quantity: '3.000' }], 'x')).toBe(3);
    expect(vehicleQty([], 'x')).toBeNull();
    expect(vehicleQty([], null)).toBeNull();
  });
});

describe('parça araması', () => {
  it('ekli Türkçe kelimeyi bulur', () => {
    expect(partMatches('KK-01 Kat kapısı kilit kontağı', 'kontak')).toBe(true);
    expect(partMatches('KK-01 Kat kapısı kilit kontağı', 'kapi kontak')).toBe(true);
    expect(partMatches('Kabin dolabı', 'dolap')).toBe(true);
    expect(partMatches('Kat kapısı kilit kontağı', 'halat')).toBe(false);
    expect(partMatches('Halat', '  ')).toBe(false);
  });
});

describe('telefon ve yol tarifi', () => {
  it('telefon okunaklı', () => {
    expect(formatPhone('+905324103001')).toBe('+90 532 410 30 01');
    expect(formatPhone('0224')).toBe('0224');
  });
  it('konum yoksa yol tarifi yok', () => {
    expect(directionsUrl('ios', { latitude: null, longitude: 1 })).toBeNull();
    expect(directionsUrl('android', { latitude: 40, longitude: 29 })).toBe('geo:40,29?q=40,29');
  });
});

describe('ekran-telefon-18 — asansöre uymayan bölümler hazır "yok" gelir', () => {
  const list = [
    { id: 'mr', title: 'Makine daireli ise', items: [{ id: 'mr1', title: 'a' }] },
    { id: 'mrl', title: 'Makine dairesiz ise', items: [{ id: 'mrl1', title: 'b' }] },
    { id: 'hyd', title: 'Hidrolik', items: [{ id: 'hyd1', title: 'c' }] },
  ];
  it('"Kalan uygun" bu asansörde olmayan maddeyi uygun yapmaz', () => {
    const a = withAbsentGroups(list, 'TRACTION_MR', {});
    expect(a).toEqual({ mrl1: 'NA', hyd1: 'NA' });
    expect(restOk(list, a)).toEqual({ mr1: 'OK', mrl1: 'NA', hyd1: 'NA' });
  });
  it('teknisyenin cevabı korunur; tahrik tipi bilinmiyorsa dokunulmaz', () => {
    expect(withAbsentGroups(list, 'TRACTION_MR', { hyd1: 'FAULT' }).hyd1).toBe('FAULT');
    expect(withAbsentGroups(list, null, {})).toEqual({});
  });
});

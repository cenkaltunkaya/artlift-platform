import { describe, expect, it } from 'vitest';
import { draftAfterRejection, isRejected } from './draft-restore';

describe('ret sonrası form geri yüklenir (mobil-09)', () => {
  const draft = {
    clientId: 'old',
    runState: 'WORKING',
    cause: 'WEAR',
    parts: [{ name: 'Kapı kilidi', quantity: 1 }],
    note: 'kilit değişti',
    signerName: 'Ayşe Yönetici',
    managerInformed: true,
    faultyItems: ['a1'],
    photos: [{ field: 'photos', uri: 'file:///outbox/old/p1.jpg', name: 'p1.jpg', type: 'image/jpeg' }],
  };
  it('seçimler, parçalar, not ve imzalayan korunur; kimlik yenilenir; dosyalar taşınmaz', () => {
    const next = draftAfterRejection(draft, 'new');
    expect(next).toMatchObject({ clientId: 'new', runState: 'WORKING', cause: 'WEAR', note: 'kilit değişti', signerName: 'Ayşe Yönetici', managerInformed: true, faultyItems: ['a1'] });
    expect(next.parts).toEqual(draft.parts);
    expect(next.photos).toEqual([]);
    expect(draft.clientId).toBe('old');
  });
  it('yalnız "işlenemedi" sonucu ret sayılır (gönderildi / telefonda bekliyor değil)', () => {
    expect(isRejected({ kind: 'UNPROCESSED', item: { status: 'UNPROCESSED' } })).toBe(true);
    expect(isRejected({ kind: 'SENT', item: { status: 'SENT' } })).toBe(false);
    expect(isRejected({ kind: 'QUEUED', item: { status: 'PENDING' } })).toBe(false);
  });
});

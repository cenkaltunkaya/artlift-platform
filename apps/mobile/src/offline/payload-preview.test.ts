import { describe, expect, it } from 'vitest';
import { payloadTexts } from './payload-preview';

describe('iletilemeyen kaydın içeriği (mobil-10)', () => {
  it('teknisyenin yazdığı metinler ve parçalar gösterilir; kimlik ve konum gösterilmez', () => {
    expect(payloadTexts({ clientId: 'x', note: ' halat gevşek ', location: { latitude: 1 }, parts: [{ name: 'Halat', quantity: 2 }, { name: '' }] })).toEqual(['halat gevşek', 'Halat × 2']);
  });
  it('gövde yoksa ya da metin yoksa boş', () => {
    expect(payloadTexts(null)).toEqual([]);
    expect(payloadTexts({ clientId: 'x', answers: { a: 'OK' } })).toEqual([]);
  });
  it('en çok 4 satır', () => {
    expect(payloadTexts({ note: 'a', description: 'b', text: 'c', reason: 'd', signerName: 'e' })).toHaveLength(4);
  });
});

import { faultTargetStatus } from '@artlift/shared';
import { describe, expect, it } from 'vitest';
import { noteServerDate, serverNow } from './server-clock';

describe('sunucu saati (Ar-Ge tur 8)', () => {
  it('Date başlığına göre telefon saatini düzeltir; bozuk başlık farkı değiştirmez', () => {
    const phone = Date.now();
    noteServerDate(new Date(phone + 10 * 60_000).toUTCString(), phone);
    expect(Math.abs(serverNow() - (Date.now() + 10 * 60_000))).toBeLessThan(2_000);
    noteServerDate('bozuk');
    expect(Math.abs(serverNow() - (Date.now() + 10 * 60_000))).toBeLessThan(2_000);
    // Telefon saati 10 dk geride olsa da arıza sunucu saatine göre gecikmiş görünür.
    const f = { status: 'ASSIGNED', createdAt: new Date(Date.now() - 25 * 60_000).toISOString(), arrivedAt: null };
    expect(faultTargetStatus(f, 30, Date.now())?.state).toBe('REMAINING');
    expect(faultTargetStatus(f, 30, serverNow() + 30_000)).toMatchObject({ state: 'OVERDUE', minutes: 5 });
    noteServerDate(new Date().toUTCString());
  });
});

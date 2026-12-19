import { describe, expect, it } from 'vitest';
import { cardStartMode, directionsUrl, formatPhone, maintenanceTapTarget, manualCodeAllowed, planChip, planRank, telUrl } from './today';

describe('Bugün: bakım günü etiketi (web PlannedChip ile aynı)', () => {
  const today = '2026-12-19';
  it('günü geçen bakım "Gecikti · gün"', () => {
    expect(planChip({ status: 'PLANNED', period: '2026-12' }, '2026-12-08', today)).toEqual({ kind: 'overdue', date: '2026-12-08' });
  });
  it('bugün ve ileri gün', () => {
    expect(planChip({ status: 'PLANNED', period: '2026-12' }, today, today)).toEqual({ kind: 'today', date: today });
    expect(planChip({ status: 'IN_PROGRESS', period: '2026-12' }, '2026-12-22', today)).toEqual({ kind: 'planned', date: '2026-12-22' });
  });
  it('önceki aydan kalan: günü olmasa da gecikti; günü ileri olsa da gecikti', () => {
    expect(planChip({ status: 'PLANNED', period: '2026-11' }, null, today)).toEqual({ kind: 'carriedOver', period: '2026-11' });
    expect(planChip({ status: 'PLANNED', period: '2026-11' }, '2026-11-30', today)?.kind).toBe('overdue');
  });
  it('biten bakımda ve günsüz bu ay bakımında etiket yok', () => {
    expect(planChip({ status: 'COMPLETED', period: '2026-11' }, '2026-11-02', today)).toBeNull();
    expect(planChip({ status: 'PLANNED', period: '2026-12' }, null, today)).toBeNull();
  });
  it('sıralama: gecikenler önce', () => {
    const r = [planChip({ status: 'PLANNED', period: '2026-12' }, null, today), planChip({ status: 'PLANNED', period: '2026-12' }, '2026-12-01', today), planChip({ status: 'PLANNED', period: '2026-12' }, today, today)].map(planRank);
    expect(r).toEqual([3, 0, 1]);
  });
});

describe('Bugün: telefon ve yol tarifi', () => {
  it('telefon okunaklı yazılır, arama bağlantısı yalın', () => {
    expect(formatPhone('+905324103001')).toBe('+90 532 410 30 01');
    expect(formatPhone('0224 413')).toBe('0224 413');
    expect(telUrl('+90 532 410 30 01')).toBe('tel:+905324103001');
  });
  it('yol tarifi konumsuz binada yok', () => {
    expect(directionsUrl(null, 29, 'ios')).toBeNull();
    expect(directionsUrl(40.1, 29.2, 'ios')).toBe('maps:0,0?q=40.1,29.2');
    expect(directionsUrl(40.1, 29.2, 'android')).toBe('geo:40.1,29.2?q=40.1,29.2');
    expect(directionsUrl(40.1, 29.2, 'web')).toContain('destination=40.1,29.2');
  });
});

describe('QR akışı', () => {
  it('QR zorunlu ve atlama yetkisi yoksa bakım kartı doğrudan kamerayı açar', () => {
    expect(maintenanceTapTarget('PLANNED', true, false)).toBe('scan');
    expect(maintenanceTapTarget('PLANNED', true, true)).toBe('screen');
    expect(maintenanceTapTarget('PLANNED', false, false)).toBe('screen');
    expect(maintenanceTapTarget('IN_PROGRESS', true, false)).toBe('screen');
  });
  it('asansör kartından başlatma: QR ile hemen; kodla ve QR zorunluysa bakım ekranına', () => {
    expect(cardStartMode({ method: 'QR', qrRequired: true, needsBuildingLocation: false })).toBe('direct');
    expect(cardStartMode({ method: 'QR', qrRequired: true, needsBuildingLocation: true })).toBe('locate');
    expect(cardStartMode({ method: 'MANUAL', qrRequired: true, needsBuildingLocation: false })).toBe('screen');
    expect(cardStartMode({ method: 'MANUAL', qrRequired: false, needsBuildingLocation: false })).toBe('direct');
  });
  it('"Kodu elle yaz" yetkisi olmayan teknisyende gizlenir', () => {
    expect(manualCodeAllowed(true, false)).toBe(false);
    expect(manualCodeAllowed(true, true)).toBe(true);
    expect(manualCodeAllowed(false, false)).toBe(true);
  });
});

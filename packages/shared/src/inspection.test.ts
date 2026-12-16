import { describe, expect, it } from 'vitest';
import { defaultFixDeadline, defaultLabelValidUntil, inspectionSettingsSchema, labelStatus } from './inspection.js';

describe('etiket durumu', () => {
  it('Geçerli / Yaklaşıyor / Süresi geçti / Yok (bitiş günü dahil geçerli)', () => {
    expect(labelStatus('GREEN', '2027-03-01', '2026-12-16')).toEqual({ status: 'VALID', daysLeft: 75 });
    expect(labelStatus('GREEN', '2027-02-14', '2026-12-16')).toEqual({ status: 'DUE_SOON', daysLeft: 60 });
    expect(labelStatus('BLUE', '2026-12-16', '2026-12-16')).toEqual({ status: 'DUE_SOON', daysLeft: 0 });
    expect(labelStatus('YELLOW', '2026-12-15', '2026-12-16')).toEqual({ status: 'EXPIRED', daysLeft: -1 });
    expect(labelStatus('NONE', '2027-12-15', '2026-12-16').status).toBe('NONE');
    expect(labelStatus('RED', null, '2026-12-16').status).toBe('NONE');
    expect(labelStatus('GREEN', '2027-02-14', '2026-12-16', 30).status).toBe('VALID');
  });

  it('varsayılan tarihler ve ayarlar', () => {
    expect(defaultLabelValidUntil('2028-02-29')).toBe('2029-03-01');
    expect(defaultFixDeadline('2026-12-16', 60)).toBe('2027-02-14');
    expect(inspectionSettingsSchema.parse({ reminderDays: [7, 60, 30, 30] }).reminderDays).toEqual([60, 30, 7]);
    expect(inspectionSettingsSchema.safeParse({ fixDeadlineDays: 0 }).success).toBe(false);
  });
});

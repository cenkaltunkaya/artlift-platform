import { describe, expect, it } from 'vitest';
import { inStaffReminderWindow } from './reminder-window.js';

describe('backend-saha-11: acil olmayan personel hatırlatması penceresi (Türkiye saati)', () => {
  const at = (hhmm: string) => new Date(`2026-12-24T${hhmm}:00+03:00`);
  it('gece yarısı ve sabah 08:30 öncesi kapalı, 08:30–21:00 açık', () => {
    expect(inStaffReminderWindow(at('00:05'))).toBe(false);
    expect(inStaffReminderWindow(at('08:29'))).toBe(false);
    expect(inStaffReminderWindow(at('08:30'))).toBe(true);
    expect(inStaffReminderWindow(at('20:59'))).toBe(true);
    expect(inStaffReminderWindow(at('21:00'))).toBe(false);
    expect(inStaffReminderWindow(at('23:30'))).toBe(false);
  });
});

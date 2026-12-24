import { describe, expect, it } from 'vitest';
import { nextTaskDue, parseQuickTask } from './task-extras.js';

// Perşembe 24.12.2026 10:00 (Türkiye)
const NOW = new Date('2026-12-24T10:00:00+03:00');
const iso = (d: Date) => d.toISOString();

describe('tekrarlayan görev: sonraki son zaman', () => {
  it('her gün / hafta içi / her hafta / her ay / her yıl; saat korunur', () => {
    const due = new Date('2026-12-24T14:30:00+03:00');
    expect(iso(nextTaskDue(due, 'DAILY', NOW))).toBe(iso(new Date('2026-12-25T14:30:00+03:00')));
    expect(iso(nextTaskDue(due, 'WEEKLY', NOW))).toBe(iso(new Date('2026-12-31T14:30:00+03:00')));
    expect(iso(nextTaskDue(due, 'MONTHLY', NOW))).toBe(iso(new Date('2027-01-24T14:30:00+03:00')));
    expect(iso(nextTaskDue(due, 'YEARLY', NOW))).toBe(iso(new Date('2027-12-24T14:30:00+03:00')));
    // Cuma → hafta içi tekrar pazartesiye geçer.
    const fri = new Date('2026-12-25T09:00:00+03:00');
    expect(iso(nextTaskDue(fri, 'WEEKDAYS', NOW))).toBe(iso(new Date('2026-12-28T09:00:00+03:00')));
  });
  it('ayın 31\'i kısa ayda son güne iner; gecikmiş görev birikmez', () => {
    expect(iso(nextTaskDue(new Date('2027-01-31T09:00:00+03:00'), 'MONTHLY', new Date('2027-01-31T10:00:00+03:00')))).toBe(iso(new Date('2027-02-28T09:00:00+03:00')));
    // 3 gün gecikmiş her gün görevi: yarına (bugünden sonraki ilk gün).
    expect(iso(nextTaskDue(new Date('2026-12-21T09:00:00+03:00'), 'DAILY', NOW))).toBe(iso(new Date('2026-12-25T09:00:00+03:00')));
  });
});

describe('hızlı eklemede tarih tanıma', () => {
  const p = (t: string) => parseQuickTask(t, NOW);
  it('yarın + saat', () => {
    expect(p('Buton siparişi yarın 14:00')).toMatchObject({ title: 'Buton siparişi', date: '2026-12-25', time: '14:00', recurrence: null });
    expect(p('Yarına Ametal ara saat 9')).toMatchObject({ title: 'Ametal ara', date: '2026-12-25', time: '09:00' });
  });
  it('gün adı, haftaya, tarih', () => {
    expect(p("Ametal'i ara cuma")).toMatchObject({ title: "Ametal'i ara", date: '2026-12-25' });
    // Bugün perşembe: "perşembe" bugündür.
    expect(p('Toplantı perşembe')).toMatchObject({ date: '2026-12-24' });
    expect(p('Toplantı haftaya salı saat 10.30')).toMatchObject({ title: 'Toplantı', date: '2026-12-29', time: '10:30' });
    expect(p('Muayene evrakı haftaya')).toMatchObject({ date: '2026-12-31' });
    expect(p('Fatura kes 5 ocak')).toMatchObject({ title: 'Fatura kes', date: '2027-01-05' });
    expect(p('Fatura kes 30.12')).toMatchObject({ date: '2026-12-30' });
    expect(p('Öbür gün halat ölç')).toMatchObject({ title: 'halat ölç', date: '2026-12-26' });
  });
  it('tekrar; geçersiz tarih başlıkta kalır; yalnız saat', () => {
    expect(p('Ekstre gönder her ay 25 ara')).toMatchObject({ title: 'Ekstre gönder', recurrence: 'MONTHLY', date: '2026-12-25' });
    expect(p('Kasa sayımı her gün')).toMatchObject({ title: 'Kasa sayımı', recurrence: 'DAILY', date: '2026-12-24' });
    expect(p('Kat 14.30 kapı')).toMatchObject({ title: 'Kat 14.30 kapı', date: null, time: null });
    // 08:00 geçti → yarın; 18:00 geçmedi → bugün.
    expect(p('Ara 08:00')).toMatchObject({ title: 'Ara', date: '2026-12-25', time: '08:00' });
    expect(p('Ara 18:00')).toMatchObject({ date: '2026-12-24' });
    expect(p('Sadece başlık')).toMatchObject({ title: 'Sadece başlık', date: null, time: null, matched: [] });
    expect(p('yarın')).toMatchObject({ title: 'yarın', date: null });
  });
});

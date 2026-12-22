import { describe, expect, it } from 'vitest';
import { androidChannelFor, notificationCategory, NOTIFICATION_CATEGORIES } from './messaging.js';
import { SYSTEM_ROLE_TEMPLATES } from './permissions.js';
import { createTaskSchema, istanbulDayEnd, taskDueIso, taskDueState, taskListSchema, TASK_DUE_NOTIFICATION } from './task.js';

const at = (iso: string) => new Date(iso);

describe('Görev (Ar-Ge tur 11)', () => {
  it('gün + saat Türkiye saatine çevrilir; saat yoksa 09:00', () => {
    expect(taskDueIso('2026-12-23', '14:30')).toBe('2026-12-23T14:30:00+03:00');
    expect(taskDueIso('2026-12-23', '')).toBe('2026-12-23T09:00:00+03:00');
    expect(taskDueIso('2026-12-23')).toBe('2026-12-23T09:00:00+03:00');
  });

  it('bugünün sonu Türkiye gününe göre (gece yarısından sonra UTC hâlâ dün)', () => {
    // 23.12 01:30 Türkiye = 22.12 22:30 UTC → gün 23.12, sonu 24.12 00:00 (+03).
    expect(istanbulDayEnd(at('2026-12-22T22:30:00Z')).toISOString()).toBe('2026-12-23T21:00:00.000Z');
  });

  it('gecikti / bugün / ileride; kapalı görevde durum yok', () => {
    const now = at('2026-12-23T10:00:00+03:00');
    expect(taskDueState({ status: 'OPEN', dueAt: '2026-12-23T09:00:00+03:00' }, now)).toBe('OVERDUE');
    expect(taskDueState({ status: 'OPEN', dueAt: '2026-12-23T10:00:00+03:00' }, now)).toBe('OVERDUE');
    expect(taskDueState({ status: 'OPEN', dueAt: '2026-12-23T23:59:00+03:00' }, now)).toBe('TODAY');
    expect(taskDueState({ status: 'OPEN', dueAt: '2026-12-24T00:00:00+03:00' }, now)).toBe('LATER');
    expect(taskDueState({ status: 'DONE', dueAt: '2026-12-20T09:00:00+03:00' }, now)).toBeNull();
  });

  it('şema: başlık zorunlu, saat dilimsiz tarih kabul edilmez, kayıt isteğe bağlı', () => {
    const base = { title: ' Teklifi sor ', assigneeId: '0193f6a2-0000-7000-8000-000000000001', dueAt: '2026-12-23T09:00:00+03:00' };
    const ok = createTaskSchema.parse(base);
    expect(ok.title).toBe('Teklifi sor');
    expect(ok.ref).toBeNull();
    expect(ok.note).toBeNull();
    expect(createTaskSchema.safeParse({ ...base, title: '  ' }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...base, dueAt: '2026-12-23T09:00' }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...base, ref: { type: 'INVOICE', id: base.assigneeId } }).success).toBe(false);
    expect(taskListSchema.parse({})).toMatchObject({ view: 'mine', status: 'open', limit: 100 });
  });

  it('bildirim kategorisi "Görev hatırlatmaları": kapatılabilir, Android "my_work" kanalı', () => {
    expect(notificationCategory(TASK_DUE_NOTIFICATION)).toBe('TASK_REMINDERS');
    expect(NOTIFICATION_CATEGORIES.TASK_REMINDERS).toEqual({ side: 'COMPANY', channel: 'PUSH', locked: false });
    expect(androidChannelFor('TASK_REMINDERS')).toBe('my_work');
  });

  it('hazır roller: ofis görev açar, teknisyen yalnız görür (kendi görevleri)', () => {
    const perms = (k: string) => SYSTEM_ROLE_TEMPLATES.find((r) => r.key === k)!.permissions as string[];
    expect(perms('office')).toEqual(expect.arrayContaining(['task.read', 'task.manage']));
    expect(perms('technician')).toContain('task.read');
    expect(perms('technician')).not.toContain('task.manage');
    expect(perms('building_manager')).not.toContain('task.read');
  });
});

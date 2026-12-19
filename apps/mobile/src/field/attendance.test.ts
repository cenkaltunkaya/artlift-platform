import { describe, expect, it } from 'vitest';
import type { OutboxItem } from '../offline/types';
import { ATTENDANCE_PATH, attendanceView, withSentAt } from './attendance';

let seq = 0;
const op = (kind: 'CHECK_IN' | 'CHECK_OUT', at: string, status: OutboxItem['status'] = 'PENDING'): OutboxItem =>
  ({ clientId: `c${++seq}`, seq, action: 'ATTENDANCE', method: 'POST', path: ATTENDANCE_PATH, body: { kind, at }, multipart: false, files: [], label: '', refType: null, refId: null, createdAt: at, attempts: 0, status, nextAttemptAt: null, lastErrorStatus: null, lastErrorCode: null, ambiguous: false, reported: false, sentAt: null }) as OutboxItem;
const day = '2026-12-19';

describe('Mesai durumu (web AttendanceCard ile aynı)', () => {
  it('kayıt yoksa "Günü başlat"', () => {
    expect(attendanceView(null, [], day)).toMatchObject({ checkedIn: false, dayDone: false, next: 'CHECK_IN', waiting: 0 });
  });
  it('sunucuda giriş varsa "Günü bitir"', () => {
    const v = attendanceView({ date: day, checkedIn: true, events: [{ kind: 'CHECK_IN', at: '2026-12-19T05:30:00Z' }] }, [], day);
    expect(v).toMatchObject({ checkedIn: true, next: 'CHECK_OUT', firstIn: '2026-12-19T05:30:00Z' });
  });
  it('çekimsiz basılan "Günü başlat" kuyruktan okunur; gönderilen ve işlenemeyen sayılmaz', () => {
    const v = attendanceView({ date: day, checkedIn: false, events: [] }, [op('CHECK_IN', '2026-12-19T06:00:00Z')], day);
    expect(v).toMatchObject({ checkedIn: true, waiting: 1, firstIn: '2026-12-19T06:00:00Z' });
    const sent = attendanceView({ date: day, checkedIn: false, events: [] }, [op('CHECK_IN', '2026-12-19T06:00:00Z', 'SENT'), op('CHECK_IN', '2026-12-19T06:01:00Z', 'UNPROCESSED')], day);
    expect(sent).toMatchObject({ checkedIn: false, waiting: 0 });
  });
  it('giriş ve çıkış sonrası "Gün bitti"', () => {
    const v = attendanceView({ date: day, checkedIn: true, events: [{ kind: 'CHECK_IN', at: '2026-12-19T05:30:00Z' }] }, [op('CHECK_OUT', '2026-12-19T15:00:00Z')], day);
    expect(v).toMatchObject({ checkedIn: false, dayDone: true, lastOut: '2026-12-19T15:00:00Z', next: 'CHECK_IN' });
  });
  it('dünkü önbellekteki olaylar bugüne sayılmaz', () => {
    expect(attendanceView({ date: '2026-12-18', checkedIn: false, events: [{ kind: 'CHECK_IN', at: 'x' }, { kind: 'CHECK_OUT', at: 'y' }] }, [], day)).toMatchObject({ dayDone: false, firstIn: null });
  });
  it('gönderim anı yalnız mesai kaydına eklenir', () => {
    const now = new Date('2026-12-19T07:00:00Z');
    expect(withSentAt(ATTENDANCE_PATH, { kind: 'CHECK_IN' }, now)).toEqual({ kind: 'CHECK_IN', sentAt: '2026-12-19T07:00:00.000Z' });
    expect(withSentAt('/payments', { a: 1 }, now)).toEqual({ a: 1 });
  });
});

describe('Mesai durumu: gönderildi ama sunucu durumu henüz yenilenmedi', () => {
  it('önbellekten sonra gönderilen giriş geçerli sayılır, bekleyen sayılmaz', () => {
    const sent = { ...op('CHECK_IN', '2026-12-19T06:00:00Z', 'SENT'), sentAt: '2026-12-19T06:05:00Z' };
    const v = attendanceView({ date: day, checkedIn: false, events: [], fetchedAt: '2026-12-19T05:00:00Z' }, [sent], day);
    expect(v).toMatchObject({ checkedIn: true, waiting: 0 });
    const old = attendanceView({ date: day, checkedIn: true, events: [], fetchedAt: '2026-12-19T07:00:00Z' }, [sent], day);
    // Sunucu durumu gönderimden sonra indiyse sunucununki geçerlidir.
    expect(old).toMatchObject({ checkedIn: true, waiting: 0, firstIn: null });
  });
});

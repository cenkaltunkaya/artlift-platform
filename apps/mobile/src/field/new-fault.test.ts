import { describe, expect, it } from 'vitest';
import { faultBody, faultFormReady, pickElevators } from './new-fault';
import type { SyncBuilding, SyncElevator } from './types';

const el = (code: string, p: Partial<SyncElevator> = {}): SyncElevator =>
  ({ id: code, code, name: 'Asansör', type: 'PASSENGER', buildingId: 'b1', driveType: null, lifecycle: 'ACTIVE', runState: 'WORKING', labelColor: 'GREEN', labelValidUntil: null, maintenanceTechnicianIsMe: false, faultTechnicianIsMe: false, archived: false, ...p }) as SyncElevator;
const b = { id: 'b1', name: 'Yeşilvadi Sitesi', address: 'Nilüfer' } as SyncBuilding;

describe('Teknisyen arıza formu', () => {
  it('önce kendi asansörlerim, arşivliler yok, arama bina adında da çalışır', () => {
    const list = [el('AL-00001'), el('AL-00009', { maintenanceTechnicianIsMe: true }), el('AL-00003', { archived: true }), el('AL-00002', { faultTechnicianIsMe: true })];
    expect(pickElevators(list, () => b, '').map((e) => e.code)).toEqual(['AL-00002', 'AL-00009', 'AL-00001']);
    expect(pickElevators(list, () => b, 'yeşil 0001').map((e) => e.code)).toEqual(['AL-00001']);
  });
  it('mahsur varsa çalışmıyor; "Ben bakıyorum" yalnız atama yetkisinde kimlikle gider', () => {
    const f = { elevatorId: 'e1', description: '  kapı kapanmıyor ', trapped: true, working: true, selfAssign: true };
    expect(faultBody(f, { canAssign: false, myUserId: 'u1' })).toEqual({ elevatorId: 'e1', description: 'kapı kapanmıyor', trapped: true, urgent: false, notWorking: true });
    expect(faultBody({ ...f, trapped: false }, { canAssign: true, myUserId: 'u1' })).toMatchObject({ notWorking: false, assigneeId: 'u1' });
    expect(faultBody({ ...f, trapped: false, selfAssign: false }, { canAssign: true, myUserId: 'u1' })).not.toHaveProperty('assigneeId');
  });
  it('asansör ve en az 3 harfli açıklama ister', () => {
    expect(faultFormReady({ elevatorId: '', description: 'abcd', trapped: false, working: true, selfAssign: true })).toBe(false);
    expect(faultFormReady({ elevatorId: 'e', description: ' ab ', trapped: false, working: true, selfAssign: true })).toBe(false);
    expect(faultFormReady({ elevatorId: 'e', description: 'abc', trapped: false, working: true, selfAssign: true })).toBe(true);
  });
});

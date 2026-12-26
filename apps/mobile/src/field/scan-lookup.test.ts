import { describe, expect, it } from 'vitest';
import { remoteOptions, scanFallback, type ScanContext } from './scan-lookup';
import { redLabelBlocks } from './today';

const ctx = (p: Partial<ScanContext> = {}): ScanContext => ({
  elevator: { id: 'e1', code: 'AL-00009', name: 'A Blok', building: { id: 'b1', name: 'Gül Apt.', hasLocation: true } },
  faults: [],
  maintenance: null,
  suggestion: { action: 'NONE' },
  ...p,
});
const all = () => true;

describe('listede olmayan asansörün QR ile açılması (mobil-13)', () => {
  it('pakette varsa çekimsiz açılır; yoksa çekim varken sunucuya sorulur; çekim yoksa bugünkü mesaj', () => {
    expect(scanFallback({ inPackage: true, online: false })).toBe('OPEN');
    expect(scanFallback({ inPackage: false, online: true })).toBe('ASK_SERVER');
    expect(scanFallback({ inPackage: false, online: false })).toBe('NOT_IN_PACKAGE');
  });

  it('arkadaşının yerine bakım: planlı bakım başlatılabilir', () => {
    const o = remoteOptions(ctx({ maintenance: { id: 'm1', status: 'PLANNED', mine: false, inProgressByMe: false }, suggestion: { action: 'MAINTENANCE_START', maintenanceId: 'm1' } }), all);
    expect(o).toEqual([{ kind: 'MAINTENANCE_START', maintenanceId: 'm1', confirmOpenFault: false }]);
  });

  it('kırmızı etiketli asansörde bakım düğmesi çıkmaz, arıza düğmesi çıkar (Cenk 26.12)', () => {
    const o = remoteOptions(
      ctx({
        maintenance: { id: 'm1', status: 'PLANNED', mine: true, inProgressByMe: false },
        maintenanceBlocked: 'RED_LABEL',
        faults: [{ id: 'f1', number: 'AR-1', status: 'ASSIGNED', trapped: false, assignedToMe: true }],
        suggestion: { action: 'FAULT_ARRIVE', faultId: 'f1' },
      }),
      all,
    );
    expect(o.map((x) => x.kind)).toEqual(['FAULT_OPEN']);
    expect(redLabelBlocks('RED', { redLabelBlocked: true })).toBe(true);
    expect(redLabelBlocks('RED', { redLabelBlocked: false })).toBe(false);
    expect(redLabelBlocks('YELLOW', { redLabelBlocked: true })).toBe(false);
    expect(redLabelBlocks('RED', {})).toBe(false);
  });

  it('havuzdaki arıza üstlenilebilir; mahsur olan önce gelir; bana atanmış arıza en üstte', () => {
    const o = remoteOptions(
      ctx({
        faults: [
          { id: 'f1', number: 'AR-1', status: 'OPEN', trapped: false, assignedToMe: false },
          { id: 'f2', number: 'AR-2', status: 'OPEN', trapped: true, assignedToMe: false },
          { id: 'f3', number: 'AR-3', status: 'ASSIGNED', trapped: false, assignedToMe: true },
        ],
        maintenance: { id: 'm1', status: 'PLANNED', mine: false, inProgressByMe: false },
        suggestion: { action: 'FAULT_ARRIVE', faultId: 'f3' },
      }),
      all,
    );
    expect(o.map((x) => x.kind)).toEqual(['FAULT_OPEN', 'FAULT_CLAIM', 'FAULT_CLAIM', 'MAINTENANCE_START']);
    expect(o[1]).toMatchObject({ faultId: 'f2', trapped: true });
    expect(o[3]).toMatchObject({ confirmOpenFault: true });
  });

  it('süren kendi bakımına devam edilir; tamamlanmış ya da başkasının sürdürdüğü bakım başlatılamaz', () => {
    expect(remoteOptions(ctx({ maintenance: { id: 'm1', status: 'IN_PROGRESS', mine: true, inProgressByMe: true }, suggestion: { action: 'MAINTENANCE_RESUME', maintenanceId: 'm1' } }), all)).toEqual([{ kind: 'MAINTENANCE_RESUME', maintenanceId: 'm1' }]);
    expect(remoteOptions(ctx({ maintenance: { id: 'm1', status: 'COMPLETED', mine: false, inProgressByMe: false } }), all)).toEqual([]);
    expect(remoteOptions(ctx({ maintenance: { id: 'm1', status: 'IN_PROGRESS', mine: false, inProgressByMe: false } }), all)).toEqual([]);
  });

  it('yetki: bakım yetkisi olmayan bakım düğmesi, üstlenme yetkisi olmayan "Üstlen" görmez', () => {
    const c = ctx({
      faults: [{ id: 'f1', number: 'AR-1', status: 'OPEN', trapped: false, assignedToMe: false }],
      maintenance: { id: 'm1', status: 'PLANNED', mine: false, inProgressByMe: false },
      suggestion: { action: 'MAINTENANCE_START', maintenanceId: 'm1' },
    });
    expect(remoteOptions(c, (p) => p === 'fault.claim').map((x) => x.kind)).toEqual(['FAULT_CLAIM']);
    expect(remoteOptions(c, (p) => p === 'maintenance.perform').map((x) => x.kind)).toEqual(['MAINTENANCE_START']);
    expect(remoteOptions(c, () => false)).toEqual([]);
  });
});

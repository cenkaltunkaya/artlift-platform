import { describe, expect, it } from 'vitest';
import { addCustomerTaskSchema, addStepSchema, arriveFaultSchema, buildingLocationSchema, createFaultSchema, deliverSchema, leaveSiteFaultSchema, qrPermissionCreateSchema, rescueFaultSchema, restockRequestSchema, startInspectionSchema, startMaintenanceSchema, withdrawPartRequestSchema } from './index';

/** 24.12.2026 — çevrimdışı kuyruk sözleşmesi: `clientId` her yerde isteğe bağlıdır (eski istemciler bozulmaz), verilirse uuid olmalıdır. */
const ID = '0193f0a0-0000-7000-8000-000000000001';
const cases: [string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }, Record<string, unknown>][] = [
  ['POST /faults', createFaultSchema, { elevatorId: ID, description: 'Kapı kapanmıyor' }],
  ['POST /faults/arrive', arriveFaultSchema, { code: 'AL-1', method: 'QR', location: null }],
  ['POST /faults/:id/rescued', rescueFaultSchema, {}],
  ['POST /faults/:id/leave-site', leaveSiteFaultSchema, {}],
  ['POST /maintenance/start', startMaintenanceSchema, { code: 'AL-1', method: 'QR', location: null }],
  ['POST /field/qr-permissions', qrPermissionCreateSchema, { kind: 'MAINTENANCE', code: 'AL-1', reason: 'DAMAGED' }],
  ['POST /field/buildings/:id/location', buildingLocationSchema, { latitude: 40, longitude: 29, accuracy: 10, ref: { type: 'fault' } }],
  ['POST /stock/my/restock-request', restockRequestSchema, {}],
  ['POST /fault-part-requests/:id/withdraw', withdrawPartRequestSchema, {}],
  ['POST /work-orders/:id/steps', addStepSchema, { title: 'Kuyu dibi temizliği' }],
  ['POST /work-orders/:id/customer-tasks', addCustomerTaskSchema, { title: 'Priz' }],
  ['POST /work-orders/:id/inspection/start', startInspectionSchema, {}],
  ['POST /work-orders/:id/deliver', deliverSchema, { receiverName: 'Ceren Yılmaz', managerInformed: true }],
];

describe('çevrimdışı kuyruk sözleşmesi: isteğe bağlı clientId', () => {
  it.each(cases)('%s: clientId olmadan geçerli, uuid ile geçerli ve korunur, bozuk kimlik reddedilir', (_name, schema, body) => {
    expect(schema.safeParse(body).success).toBe(true);
    const withId = schema.safeParse({ ...body, clientId: ID });
    expect(withId.success).toBe(true);
    expect((withId.data as { clientId?: string }).clientId).toBe(ID);
    expect(schema.safeParse({ ...body, clientId: 'abc' }).success).toBe(false);
  });

  it('leave-site gövdesiz çağrılabilir; arıza açmada occurredAt ISO (saat dilimli) olmalı', () => {
    expect(leaveSiteFaultSchema.safeParse(undefined)).toMatchObject({ success: true, data: {} });
    const base = { elevatorId: ID, description: 'Kapı kapanmıyor' };
    expect(createFaultSchema.safeParse({ ...base, occurredAt: '2026-12-24T10:00:00.000Z' }).success).toBe(true);
    expect(createFaultSchema.safeParse({ ...base, occurredAt: '2026-12-24T13:00:00+03:00' }).success).toBe(true);
    expect(createFaultSchema.safeParse({ ...base, occurredAt: '24.12.2026 10:00' }).success).toBe(false);
  });
});

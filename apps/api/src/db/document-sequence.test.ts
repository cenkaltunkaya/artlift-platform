import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import { nextDocumentNumber } from './document-sequence.js';
import { resetData } from '../../test/helpers.js';

let prisma: PrismaClient;
let tenantId: string;
beforeAll(async () => {
  tenantId = (await resetData()).a.tenantId;
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.APP_DATABASE_URL! }) });
});
afterAll(async () => {
  await prisma.$disconnect();
});

const next = () =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return nextDocumentNumber(tx, tenantId, 'revision', 'RVZ', new Date('2026-06-01T00:00:00Z'));
  });

describe('Belge numarası', () => {
  it('eşzamanlı 20 istekte numaralar benzersiz ve boşluksuzdur', async () => {
    const nums = await Promise.all(Array.from({ length: 20 }, next));
    expect(new Set(nums).size).toBe(20);
    expect(nums.sort()).toEqual(Array.from({ length: 20 }, (_, i) => `RVZ-2026-${String(i + 1).padStart(4, '0')}`));
  });

  // Denetim 24.12.2026, test-22: yıl sınırı Türkiye saatine göredir; her yıl sayaç 0001'den başlar.
  it('test-22: 31 Aralık 23:59 (Türkiye) son 2026 numarasını, 1 Ocak 00:00 ilk 2027 numarasını alır', async () => {
    const at = (iso: string, key = 'fault', prefix = 'AR') =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return nextDocumentNumber(tx, tenantId, key, prefix, new Date(iso));
      });
    // Türkiye UTC+3: 31.12.2026 23:59 = 20:59Z; 01.01.2027 00:00 = 21:00Z (UTC'ye göre hâlâ 2026).
    expect(await at('2026-12-31T20:58:00Z')).toBe('AR-2026-0001');
    expect(await at('2026-12-31T20:59:59Z')).toBe('AR-2026-0002');
    expect(await at('2026-12-31T21:00:00Z')).toBe('AR-2027-0001');
    expect(await at('2026-12-31T23:30:00Z')).toBe('AR-2027-0002');
    expect(await at('2027-01-01T08:00:00Z')).toBe('AR-2027-0003');
    // Geç gelen 2026 kaydı (ör. çevrimdışı kuyruk) 2026 sayacından devam eder; 2027 sayacı etkilenmez.
    expect(await at('2026-12-31T20:00:00Z')).toBe('AR-2026-0003');
    expect(await at('2027-01-01T09:00:00Z')).toBe('AR-2027-0004');
    // Başka belge türü kendi sayacını kullanır; yıl sonu (UTC 1 Ocak 00:30 = Türkiye 03:30) 2027'dir.
    expect(await at('2027-01-01T00:30:00Z', 'quote', 'TKF')).toBe('TKF-2027-0001');
    // 2027 → 2028 geçişi de aynı kuralla.
    expect(await at('2027-12-31T20:59:00Z')).toBe('AR-2027-0005');
    expect(await at('2027-12-31T21:00:00Z')).toBe('AR-2028-0001');
  });
});
void pg;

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
});
void pg;

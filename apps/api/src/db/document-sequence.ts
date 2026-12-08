import type { Tx } from './prisma.service.js';

/**
 * Sıradaki belge numarasını üretir: RVZ-2026-0004. Satır kilidiyle artırıldığı için
 * eşzamanlı isteklerde aynı numara iki kez verilmez; numara sonradan değiştirilemez.
 */
export async function nextDocumentNumber(
  tx: Tx,
  tenantId: string,
  docType: string,
  prefix: string,
  date = new Date(),
): Promise<string> {
  const year = Number(
    new Intl.DateTimeFormat('en', { timeZone: 'Europe/Istanbul', year: 'numeric' }).format(date),
  );
  const rows = await tx.$queryRaw<{ last_no: number }[]>`
    INSERT INTO document_sequence (tenant_id, doc_type, year, last_no)
    VALUES (${tenantId}::uuid, ${docType}, ${year}, 1)
    ON CONFLICT (tenant_id, doc_type, year) DO UPDATE SET last_no = document_sequence.last_no + 1
    RETURNING last_no`;
  const n = rows[0]!.last_no;
  return `${prefix}-${year}-${String(n).padStart(4, '0')}`;
}

/**
 * Yıla bağlı olmayan sıra (asansör kodu AL-00123 gibi). `count` kadar numara ayırır ve
 * ilk numarayı döner; toplu içe aktarmada tek sorguyla blok ayrılır.
 */
export async function reserveSequence(tx: Tx, tenantId: string, docType: string, count = 1): Promise<number> {
  const rows = await tx.$queryRaw<{ last_no: number }[]>`
    INSERT INTO document_sequence (tenant_id, doc_type, year, last_no)
    VALUES (${tenantId}::uuid, ${docType}, 0, ${count})
    ON CONFLICT (tenant_id, doc_type, year) DO UPDATE SET last_no = document_sequence.last_no + ${count}
    RETURNING last_no`;
  return rows[0]!.last_no - count + 1;
}

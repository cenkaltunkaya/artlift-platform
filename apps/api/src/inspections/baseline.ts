import type { Tx } from '../db/prisma.service.js';

/**
 * Başlangıç aktarımı (geçerli firma): kartında etiket bilgisi olup hiç denetim kaydı olmayan asansörlere onaylı
 * "Başlangıç kaydı". Veritabanı işlevi inspection_baseline (migration da aynısını çağırır); tekrar çalıştırmak
 * mükerrer kayıt açmaz. `elevatorId` verilirse yalnızca o asansör.
 */
export async function runBaseline(tx: Tx, elevatorId: string | null = null): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`SELECT inspection_baseline(${elevatorId}::uuid) AS n`;
  return Number(rows[0]?.n ?? 0);
}

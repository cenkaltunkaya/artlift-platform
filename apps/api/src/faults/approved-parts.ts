import type { Tx } from '../db/prisma.service.js';

export type ApprovedPart = { materialId: string | null; name: string; quantity: number; unit: string | null; partRequestId: string };

/**
 * Ek istekler 1 / Ar-Ge tur 6 kalanları: kapatma formuna hazır gelecek onaylı parçalar (fiyatsız). Kaynaklar: onaylı parça
 * talebinin teklifindeki malzeme kalemleri (ofis kayıtsız parçanın karşılığını seçmiş olabilir; talepte kayıtsız kalıp
 * teklife aynı adla giren kalemler de) ve arızadan doğrudan açılıp onaylanan, işi yapılmamış teklifin malzeme kalemleri.
 * `partRequestId` her onayın kimliğidir (teklifte `quote:<id>`): istemci her onayı bir kez ekler.
 * Web saha ekranı (arıza ayrıntısı) ve telefon saha paketi aynı işlevi kullanır.
 */
export async function approvedFaultParts(tx: Tx, faultId: string): Promise<ApprovedPart[]> {
  const out: ApprovedPart[] = [];
  const requests = await tx.faultPartRequest.findMany({
    where: { faultId, deletedAt: null },
    select: { id: true, status: true, quoteId: true, lines: { select: { materialId: true, name: true } } },
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
  });
  for (const r of requests) {
    if (r.status !== 'APPROVED' || !r.quoteId) continue;
    const lines = await tx.quoteLine.findMany({ where: { quoteId: r.quoteId }, select: { materialId: true, name: true, quantity: true, unit: true }, orderBy: { position: 'asc' } });
    const unregistered = new Set(r.lines.filter((l) => !l.materialId).map((l) => l.name.trim().toLocaleLowerCase('tr')));
    for (const l of lines)
      if (l.materialId || unregistered.has(l.name.trim().toLocaleLowerCase('tr')))
        out.push({ materialId: l.materialId, name: l.name, quantity: Number(l.quantity.toFixed(3)), unit: l.unit, partRequestId: r.id });
  }
  const requestQuoteIds = requests.map((r) => r.quoteId).filter((v): v is string => Boolean(v));
  const quotes = await tx.quote.findMany({
    where: { faultId, id: { notIn: requestQuoteIds }, status: 'APPROVED', workDoneAt: null, deletedAt: null },
    select: { id: true, lines: { select: { materialId: true, name: true, quantity: true, unit: true }, orderBy: { position: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const q of quotes)
    for (const l of q.lines) if (l.materialId) out.push({ materialId: l.materialId, name: l.name, quantity: Number(l.quantity.toFixed(3)), unit: l.unit, partRequestId: `quote:${q.id}` });
  return out;
}

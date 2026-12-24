import { localParts } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { staffWhere } from '../oncall/oncall.service.js';

/**
 * Arıza ayarlarındaki "uyarı alacak yetkililer"den bugün ULAŞILABİLİR olanlar (mahsur kalma SMS'i, "üstlenilmedi" /
 * "yanıt vermedi" SMS'i, parça talebi tekrar uyarısı). Denetim 24.12.2026 (backend-saha-21): liste kendi kendine
 * bozulabiliyordu — kişi ayrıldıysa ya da izindeyse uyarı kimseye gitmiyordu. Kural:
 * 1. Ayardaki kişilerden etkin (pasif/arşivli olmayan) ve bugün onaylı izinde OLMAYANLAR.
 * 2. Hiçbiri kalmadıysa (ya da ayar boşsa) firma yetkilileri; önce izinde olmayanlar, hepsi izindeyse tümü
 *    (uyarı sahipsiz kalmasın).
 */
export async function reachableAlertUsers(tx: Tx, configured: string[], now = new Date()): Promise<string[]> {
  const day = new Date(`${localParts(now).date}T00:00:00Z`);
  const onLeave = new Set((await tx.leaveRequest.findMany({ where: { status: 'APPROVED', startDate: { lte: day }, endDate: { gte: day } }, select: { userId: true } })).map((r) => r.userId));
  if (configured.length) {
    const active = new Set((await tx.user.findMany({ where: { ...staffWhere, id: { in: configured } }, select: { id: true } })).map((u) => u.id));
    const ids = configured.filter((id) => active.has(id) && !onLeave.has(id));
    if (ids.length) return ids;
  }
  const owners = (await tx.user.findMany({ where: { ...staffWhere, roleAssignments: { some: { role: { systemKey: 'owner' } } } }, select: { id: true } })).map((o) => o.id);
  const here = owners.filter((id) => !onLeave.has(id));
  return here.length ? here : owners;
}

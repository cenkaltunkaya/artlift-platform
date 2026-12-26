import { defectLabel } from '@artlift/shared';
import { dayOrNull } from '../contracts/common.js';
import type { Tx } from '../db/prisma.service.js';

/** Kırmızı etiket özeti (docs/01 "Kırmızı etiket 60 gün takibi"): en yakın kusur giderme son tarihi ve kalan gün. */
export type RedLabel = { count: number; fixDeadline: string | null; daysLeft: number | null };
type LabelRow = { id: string; labelFixDeadline: Date | null };

export function redLabelSummary(ids: string[], red: Map<string, LabelRow>, day: string): RedLabel | null {
  const rows = [...new Set(ids)].flatMap((id) => red.get(id) ?? []);
  if (!rows.length) return null;
  const fixDeadline = rows.flatMap((r) => dayOrNull(r.labelFixDeadline) ?? []).sort()[0] ?? null;
  return { count: rows.length, fixDeadline, daysLeft: defectLabel('RED', fixDeadline, day)?.daysLeft ?? null };
}

/** Verilen asansörlerden şu an kırmızı etiketli olanlar. */
export async function redElevators(tx: Tx, ids: string[]): Promise<Map<string, LabelRow>> {
  if (!ids.length) return new Map();
  const rows = await tx.elevator.findMany({ where: { id: { in: [...new Set(ids)] }, labelColor: 'RED', archivedAt: null }, select: { id: true, labelFixDeadline: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

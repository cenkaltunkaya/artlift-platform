/**
 * 24.12.2026 denetim (mobil-17) — Bugün'deki bakım listesi. 150–300 asansörlü ustada liste uzundur:
 * - Tamamlanan bakımlar varsayılan KAPALI gelir ("Tamamlananlar (N)" satırıyla açılır); açık işler önde kalır.
 * - Liste "görünen kadarını çiz" yöntemiyle (FlatList) çizilir; burada yalnız satırların sırası kurulur.
 */
export type TodayRow<T> = { kind: 'maintenance'; key: string; row: T } | { kind: 'completedToggle'; key: string; count: number; open: boolean };

export function todayRows<T extends { m: { id: string; status: string } }>(rows: T[], showCompleted: boolean): TodayRow<T>[] {
  const open = rows.filter((r) => r.m.status !== 'COMPLETED');
  const done = rows.filter((r) => r.m.status === 'COMPLETED');
  const out: TodayRow<T>[] = open.map((row) => ({ kind: 'maintenance', key: row.m.id, row }));
  if (done.length) {
    out.push({ kind: 'completedToggle', key: 'completed-toggle', count: done.length, open: showCompleted });
    if (showCompleted) for (const row of done) out.push({ kind: 'maintenance', key: row.m.id, row });
  }
  return out;
}

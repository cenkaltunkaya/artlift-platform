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

/**
 * mobil-26 (7) — Bugün sıralaması (tutarlı; her çift için aynı kural). Önce durum (süren, planlı, tamamlanan).
 * "Yakından uzağa" seçiliyken aynı durumda konumu bilinenler mesafeye göre ÖNCE, konumu olmayanlar sonda;
 * eşitlikte ve "plana göre"de geciken önce, sonra bölge ve asansör kodu.
 */
export type TodaySortRow = { status: 'IN_PROGRESS' | 'PLANNED' | 'COMPLETED'; dist: number | null; planRank: number; region: string; code: string };

const STATUS_RANK = { IN_PROGRESS: 0, PLANNED: 1, COMPLETED: 2 } as const;

export function compareToday(a: TodaySortRow, b: TodaySortRow, sort: 'nearest' | 'plan' | string): number {
  const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (byStatus) return byStatus;
  if (sort === 'nearest') {
    if (a.dist != null && b.dist != null) {
      if (a.dist !== b.dist) return a.dist - b.dist;
    } else if (a.dist != null) return -1;
    else if (b.dist != null) return 1;
  }
  return a.planRank - b.planRank || a.region.localeCompare(b.region) || a.code.localeCompare(b.code);
}

/** mobil-26 (6) — stok adedi kullanıcının diliyle ("1.250,5" tr / "1,250.5" en); en çok 3 ondalık, gereksiz sıfır yok. */
export function quantityText(v: string | number | null | undefined, locale: string): string {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n)) return '—';
  return n.toLocaleString(locale === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 3 });
}

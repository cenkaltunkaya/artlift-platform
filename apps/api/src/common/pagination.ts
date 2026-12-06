export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** İmleç tabanlı sayfalama: limit+1 kayıt çekilir, fazlası varsa son kaydın id'si imleç olur. */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
}

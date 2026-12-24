/**
 * 24.12.2026 denetim (mobil-12) — tarih alanı. Ekranda "24.12.2026" (gün.ay.yıl) gösterilir ve öyle yazılır; sunucuya
 * giden değer değişmez ("2026-12-24"). Saf işlevler: maske, çeviri, takvim ızgarası.
 */

/** Yazılan metni rakam rakam "GG.AA.YYYY" kalıbına sokar (noktaları kendisi koyar). */
export function maskDate(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}.${d.slice(2)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const toIso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;

export function isValidYmd(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** "24.12.2026" → "2026-12-24"; eksik ya da takvimde olmayan tarih (31.02) → null. */
export function parseDisplayDate(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isValidYmd(y, mo, d) ? toIso(y, mo, d) : null;
}

/** "2026-12-24" → "24.12.2026"; geçersizse boş. */
export function displayDate(iso: string | null | undefined): string {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

export function parseIso(iso: string | null | undefined): { y: number; m: number; d: number } | null {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const r = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  return isValidYmd(r.y, r.m, r.d) ? r : null;
}

/** Ay ızgarası: haftalar Pazartesi başlar; ay dışı hücreler null. */
export function monthGrid(y: number, m: number): (number | null)[][] {
  const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function shiftMonth(y: number, m: number, by: number): { y: number; m: number } {
  const n = y * 12 + (m - 1) + by;
  return { y: Math.floor(n / 12), m: (n % 12) + 1 };
}

/** Gösterim saat dilimi her zaman Europe/Istanbul (CLAUDE.md). */
export const TIME_ZONE = 'Europe/Istanbul';

export function hhmm(iso: string | null | undefined, locale = 'tr'): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function dateTime(iso: string | null | undefined, locale = 'tr'): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function day(iso: string | null | undefined, locale = 'tr'): string {
  if (!iso) return '';
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  return new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

/** Türkiye saatine göre bugünün tarihi: '2026-12-17'. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

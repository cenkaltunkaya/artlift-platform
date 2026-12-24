'use client';
import { useFormatter, useNow } from 'next-intl';

/** Tarih/saat her zaman Türkiye saatiyle gösterilir. */
export function useDate() {
  const f = useFormatter();
  // "3 dakika önce" gibi göreli zamanlar için referans an; dakikada bir yenilenir (sunucu/istemci farkı uyarısı da önlenir).
  const now = useNow({ updateInterval: 60_000 });
  return {
    dateTime: (v: string | Date | null | undefined) =>
      v ? f.dateTime(new Date(v), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }) : '—',
    date: (v: string | Date | null | undefined) =>
      v ? f.dateTime(new Date(v), { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }) : '—',
    /** "18 Aralık 2026 Cuma" */
    longDate: (v: string | Date | null | undefined) =>
      v ? f.dateTime(new Date(v), { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'Europe/Istanbul' }) : '—',
    time: (v: string | Date | null | undefined) =>
      v ? f.dateTime(new Date(v), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }) : '—',
    relative: (v: string | Date) => f.relativeTime(new Date(v), now),
  };
}

/** +905321112233 → +90 532 111 22 33 (ortak pakette; telefon uygulaması da aynısını kullanır). */
export { formatPhone } from '@artlift/shared';

export const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
export const initials = (u: { firstName: string; lastName: string }) =>
  `${u.firstName.charAt(0)}${u.lastName.charAt(0)}`.toLocaleUpperCase('tr');

/**
 * Serbest yazılmış telefon (tedarikçi kartı gibi): Türkiye numarası gruplanır (0212 000 00 00), başka biçim olduğu gibi kalır.
 */
export function displayPhone(raw: string) {
  const d = raw.replace(/[^\d+]/g, '');
  const m = /^(?:\+90|90|0)?(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(d);
  return m ? `0${m[1]} ${m[2]} ${m[3]} ${m[4]}` : raw;
}

/**
 * 24.12.2026 denetim (ekran-masaustu-saha-17): ekranda gösterilen telefon tek biçimde yazılır (+90 532 111 22 33; cari,
 * bina ve personel listeleriyle aynı). Türkiye numarası değilse yazıldığı gibi kalır. Form alanlarını doldurmak için
 * `displayPhone` kullanılmaya devam eder.
 */
export function showPhone(raw: string) {
  const d = raw.replace(/[^\d+]/g, '');
  const m = /^(?:\+90|90|0)?(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(d);
  return m ? `+90 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : raw;
}

/**
 * Adres satırı: adres metni ilçeyi/ili zaten içeriyorsa yinelenmez ("… Nilüfer/Bursa, Nilüfer, Bursa" olmasın;
 * ekran-portal-21).
 */
export function addressLine(address?: string | null, district?: string | null, city?: string | null) {
  const has = (part: string) => (address ?? '').toLocaleLowerCase('tr').includes(part.toLocaleLowerCase('tr'));
  return [address, ...[district, city].filter((p): p is string => !!p?.trim() && !has(p.trim()))].filter(Boolean).join(', ');
}

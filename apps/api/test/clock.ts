import { vi } from 'vitest';

/**
 * Denetim 24.12.2026, test-21: testlerde program saatini tek yerden ayarlar. Yalnız `Date` taklit edilir
 * (zamanlayıcılar gerçek kalır; istekler ve veritabanı bağlantıları etkilenmez).
 *
 * Sınır: veritabanının kendi saati (`now()`, `created_at` varsayılanı) İLERİ ALINMAZ. Bu yüzden saat ayarlı testler
 * yalnız programın hesapladığı şeyleri sınar: belge numarası yılı, "bugün" (Türkiye), dönem (ay), vade hesabı.
 * Kayıtları SQL `now()` ile eskiten testlerle aynı dosyada kullanılmaz.
 *
 * Kullanım:
 *   setClock(MOMENTS.newYearEve);  // 31.12.2026 23:58 Türkiye
 *   ...
 *   setClock(MOMENTS.newYear);     // 01.01.2027 00:02 Türkiye
 *   afterEach(resetClock)
 */
export function setClock(at: string | Date) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(typeof at === 'string' ? new Date(at) : at);
}

export function resetClock() {
  vi.useRealTimers();
}

/** Türkiye saati (UTC+3, yaz saati yok) ile bir an: `istanbul('2027-01-01', '00:02')`. */
export function istanbul(date: string, time = '12:00') {
  return new Date(`${date}T${time}:00+03:00`);
}

/** Hazır senaryolar: yıl sonu, ay sonu, gece yarısı (hepsi Türkiye saati). */
export const MOMENTS = {
  /** 31 Aralık 2026 23:58: yılın son dakikaları (UTC'ye göre 20:58). */
  newYearEve: istanbul('2026-12-31', '23:58'),
  /** 1 Ocak 2027 00:02: yeni yılın ilk dakikaları (UTC'ye göre hâlâ 31 Aralık 21:02). */
  newYear: istanbul('2027-01-01', '00:02'),
  /** 1 Ocak 2027 10:00: yılbaşı sabahı (ilk iş saati). */
  newYearMorning: istanbul('2027-01-01', '10:00'),
  /** 31 Ocak 2027 23:58 → 1 Şubat 00:02: ay sonu. */
  monthEnd: istanbul('2027-01-31', '23:58'),
  monthStart: istanbul('2027-02-01', '00:02'),
  /** 28 Şubat 2027 23:58 (2027 artık yıl değil): kısa ay sonu. */
  februaryEnd: istanbul('2027-02-28', '23:58'),
  marchStart: istanbul('2027-03-01', '00:02'),
} as const;

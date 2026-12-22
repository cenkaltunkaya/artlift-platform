import { clockOffsetFromDateHeader } from '@artlift/shared';

/**
 * Ar-Ge tur 8: sunucu saati. Her API yanıtının `Date` başlığından telefon saatiyle fark tutulur; arıza hedef süresi
 * sayacı telefonun saati yanlış olsa da sunucu saatine göre akar. Çevrimdışında son bilinen fark kullanılır.
 */
let offsetMs = 0;

export function noteServerDate(header: string | null | undefined, receivedAt = Date.now()) {
  const o = clockOffsetFromDateHeader(header, receivedAt);
  if (o !== null) offsetMs = o;
}

export const serverNow = () => Date.now() + offsetMs;

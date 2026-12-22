import { clockOffsetFromDateHeader } from '@artlift/shared';

/**
 * Ar-Ge tur 8: sunucu saati. Her API yanıtının `Date` başlığından istemci saatiyle fark tutulur; canlı sayaçlar
 * (arıza hedef süresi) bilgisayarın saati yanlış olsa da sunucu saatine göre akar.
 */
let offsetMs = 0;

export function noteServerDate(header: string | null) {
  const o = clockOffsetFromDateHeader(header, Date.now());
  if (o !== null) offsetMs = o;
}

export const serverNow = () => Date.now() + offsetMs;

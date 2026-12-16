/**
 * Telefon numarasını E.164 biçimine çevirir. Ülke kodu yazılmamışsa Türkiye (+90) varsayılır.
 * Kabul: "0532 123 45 67", "532-123-4567", "+90 532 123 45 67", "+966 50 123 4567"
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) digits = digits.slice(2);
  if (hasPlus) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10 && digits.startsWith('5')) return `+90${digits}`;
  if (digits.length === 10) return `+90${digits}`;
  return null;
}

/** Ekranda gösterim için numarayı gizler: +905321234567 → "+90 532 *** ** 67". */
export const maskPhone = (e164: string) => e164.replace(/^(\+\d{2})(\d{3})\d+(\d{2})$/, '$1 $2 *** ** $3');

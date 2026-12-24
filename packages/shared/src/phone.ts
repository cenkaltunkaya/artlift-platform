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

/**
 * Ekranda okunaklı gösterim (web ve telefon aynı): +905324103001 → "+90 532 410 30 01".
 * Türkiye dışı veya biçimi tanınmayan numara olduğu gibi döner.
 */
export function formatPhone(e164: string) {
  // Boşluk, tire ve parantezle yazılmış numara da tanınır (telefon uygulaması eski kayıtları böyle gösterebiliyor).
  const m = /^\+90(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(e164.replace(/[\s()-]/g, ''));
  return m ? `+90 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : e164;
}

/** WhatsApp sohbet bağlantısı (mesaj gönderilmez, uygulama açılır): +905321234567 → https://wa.me/905321234567 */
export function whatsappLink(phone: string) {
  const e164 = phone.startsWith('+') ? phone : normalizePhone(phone);
  return e164 ? `https://wa.me/${e164.slice(1)}` : null;
}

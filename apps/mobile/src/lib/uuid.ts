/**
 * UUIDv7 (zaman sıralı): gönderim kuyruğundaki `clientId` telefonda üretilir (mimari M.3). Sunucu herhangi bir UUID'yi
 * kabul eder; v7 seçimi kayıtların oluşturma sırasıyla dizilmesi içindir. Rastgele bayt kaynağı dışarıdan verilir
 * (uygulamada expo-crypto, testte sabit).
 */
export type RandomBytes = (n: number) => Uint8Array;

export function uuidv7(random: RandomBytes, now: number = Date.now()): string {
  const b = random(16);
  if (b.length < 16) throw new Error('random bytes');
  const ts = BigInt(Math.max(0, Math.floor(now)));
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70; // sürüm 7
  b[8] = (b[8]! & 0x3f) | 0x80; // RFC 4122 varyantı
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

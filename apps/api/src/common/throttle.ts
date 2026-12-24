/**
 * Hız sınırı çarpanı. Canlıda 1'dir (varsayılan). Uçtan uca testler tek adresten çok sayıda
 * giriş yaptığı için yalnızca test ortamında büyütülür (THROTTLE_MULTIPLIER=20).
 */
// guvenlik-28: canlıda (NODE_ENV=production) çarpan yok sayılır; yanlış ayarla koruma gevşemez.
const MULT = process.env.NODE_ENV === 'production' ? 1 : Math.max(1, Number(process.env.THROTTLE_MULTIPLIER ?? 1) || 1);
export const limit = (n: number) => n * MULT;

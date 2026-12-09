/**
 * Hız sınırı çarpanı. Canlıda 1'dir (varsayılan). Uçtan uca testler tek adresten çok sayıda
 * giriş yaptığı için yalnızca test ortamında büyütülür (THROTTLE_MULTIPLIER=20).
 */
const MULT = Math.max(1, Number(process.env.THROTTLE_MULTIPLIER ?? 1) || 1);
export const limit = (n: number) => n * MULT;

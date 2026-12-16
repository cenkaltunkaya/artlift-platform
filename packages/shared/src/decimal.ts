/**
 * Para hesabı için kayan noktasız ondalık aritmetik (BigInt tabanlı).
 * Değer = v / 10^s. Tutarlar metin olarak taşınır ("1250.50"); hesap tam sayılarla yapılır,
 * yuvarlama "yarım yukarı" (sıfırdan uzağa) kuralıyla 2 haneye yapılır.
 * Sunucu ve istemci aynı fonksiyonu kullanır (teklif önizlemesi ile kayıt aynı sonucu verir).
 */
export type Fixed = { v: bigint; s: number };

const TEN = 10n;
const pow10 = (n: number) => TEN ** BigInt(n);

/** "1234.5", "-0.75", 12, 12.5 → Fixed. Geçersizse hata fırlatır. */
export function fx(value: string | number | bigint | Fixed): Fixed {
  if (typeof value === 'object') return value;
  if (typeof value === 'bigint') return { v: value, s: 0 };
  const text = typeof value === 'number' ? numberText(value) : value.trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) throw new Error(`Geçersiz ondalık sayı: ${value}`);
  const frac = m[3] ?? '';
  const v = BigInt(m[2]! + frac) * (m[1] ? -1n : 1n);
  return { v, s: frac.length };
}

function numberText(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Geçersiz sayı: ${n}`);
  // 1e-7 gibi üslü gösterimleri önlemek için en fazla 10 hane.
  const s = n.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

function align(a: Fixed, b: Fixed): [bigint, bigint, number] {
  const s = Math.max(a.s, b.s);
  return [a.v * pow10(s - a.s), b.v * pow10(s - b.s), s];
}

export const fxAdd = (a: Fixed, b: Fixed): Fixed => {
  const [x, y, s] = align(a, b);
  return { v: x + y, s };
};
export const fxSub = (a: Fixed, b: Fixed): Fixed => {
  const [x, y, s] = align(a, b);
  return { v: x - y, s };
};
export const fxMul = (a: Fixed, b: Fixed): Fixed => ({ v: a.v * b.v, s: a.s + b.s });
export const fxCmp = (a: Fixed, b: Fixed): number => {
  const [x, y] = align(a, b);
  return x === y ? 0 : x < y ? -1 : 1;
};
export const fxIsZero = (a: Fixed) => a.v === 0n;
export const fxNeg = (a: Fixed): Fixed => ({ v: -a.v, s: a.s });
export const fxMin = (a: Fixed, b: Fixed) => (fxCmp(a, b) <= 0 ? a : b);
export const FX_ZERO: Fixed = { v: 0n, s: 0 };

/** Tam sayı bölmesi, yarım yukarı (sıfırdan uzağa) yuvarlama. */
function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new Error('Sıfıra bölme');
  const neg = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (2n * ad);
  return neg ? -q : q;
}

/** `places` haneye yuvarlar (yarım yukarı). */
export function fxRound(a: Fixed, places = 2): Fixed {
  if (a.s <= places) return { v: a.v * pow10(places - a.s), s: places };
  return { v: divRound(a.v, pow10(a.s - places)), s: places };
}

/** a / b, `places` haneye yuvarlanmış. */
export function fxDiv(a: Fixed, b: Fixed, places = 2): Fixed {
  // a.v/10^a.s ÷ b.v/10^b.s = (a.v·10^(b.s+places)) / (b.v·10^a.s) · 10^-places
  return { v: divRound(a.v * pow10(b.s + places), b.v * pow10(a.s)), s: places };
}

/** a × yüzde / 100, `places` haneye yuvarlanmış. */
export const fxPercent = (a: Fixed, percent: Fixed, places = 2): Fixed => fxRound({ v: a.v * percent.v, s: a.s + percent.s + 2 }, places);

/** Metin gösterim: sabit `places` hane ("1250.50"). */
export function fxText(a: Fixed, places = 2): string {
  const r = fxRound(a, places);
  const neg = r.v < 0n;
  const digits = (neg ? -r.v : r.v).toString().padStart(places + 1, '0');
  const int = places ? digits.slice(0, -places) : digits;
  const frac = places ? `.${digits.slice(-places)}` : '';
  return `${neg ? '-' : ''}${int}${frac}`;
}

/** Bir tutarı oranlarına göre paylaştırır; toplam tam olarak `total`'e eşittir (en büyük kalan yöntemi). */
export function fxAllocate(total: Fixed, weights: Fixed[], places = 2): Fixed[] {
  const t = fxRound(total, places);
  const s = Math.max(places, ...weights.map((w) => w.s));
  const ws = weights.map((w) => w.v * pow10(s - w.s));
  const sum = ws.reduce((x, y) => x + y, 0n);
  if (sum === 0n) return weights.map(() => ({ v: 0n, s: places }));
  const raw = ws.map((w) => t.v * w);
  const floor = raw.map((r) => r / sum);
  let rest = t.v - floor.reduce((x, y) => x + y, 0n);
  const order = raw.map((r, i) => ({ i, rem: r % sum })).sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const o of order) {
    if (rest <= 0n) break;
    floor[o.i]! += 1n;
    rest -= 1n;
  }
  return floor.map((v) => ({ v, s: places }));
}

/** Para metni olarak geçerli mi ("1250", "1250.5", "1250.50"). */
export const isMoneyText = (s: string) => /^\d{1,13}(\.\d{1,2})?$/.test(s);

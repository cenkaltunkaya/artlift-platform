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

/**
 * Formda elle yazılan tutar/miktarı ("1.500", "1.500,50", "1500,5", "1500.50") hesaba uygun
 * "1500.50" metnine çevirir. Boş veya geçersizse null. Kayan nokta kullanılmaz.
 * Kural (Türkçe alışkanlığı esas):
 * - Hem "." hem "," varsa: sondaki ayraç ondalık, diğeri binlik ("1.500,50"; İngilizce "1,500.50" de doğru okunur).
 * - Yalnızca "," varsa: ondalık ("1500,5").
 * - Yalnızca "." varsa: "1.500" / "12.345.678" gibi tam 3'lü gruplar binlik; diğerleri ondalık ("1500.50", "1.5", "0.125").
 */
export function parseDecimalInput(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  const t = input.replace(/[\s ₺]/g, '').replace(/(TL|TRY)$/i, '');
  if (!t) return null;
  const hasDot = t.includes('.');
  const hasComma = t.includes(',');
  let int: string;
  let frac = '';
  if (hasDot && hasComma) {
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const group = dec === ',' ? '.' : ',';
    const [a, b, ...rest] = t.split(dec);
    if (rest.length || b === undefined) return null;
    const groupRe = new RegExp(`^[1-9]\\d{0,2}(\\${group}\\d{3})+$`);
    if (!groupRe.test(a!)) return null;
    int = a!.split(group).join('');
    frac = b;
  } else if (hasComma) {
    const parts = t.split(',');
    if (parts.length !== 2) return null;
    [int, frac] = parts as [string, string];
  } else if (hasDot) {
    if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) int = t.replace(/\./g, '');
    else {
      const parts = t.split('.');
      if (parts.length !== 2) return null;
      [int, frac] = parts as [string, string];
    }
  } else int = t;
  if (!/^\d+$/.test(int) || !/^\d*$/.test(frac)) return null;
  return frac ? `${int}.${frac}` : int;
}

/** Para tutarında izin verilen en fazla kuruş hanesi. */
export const MONEY_SCALE = 2;

/** Normalleştirilmiş sayı metnindeki anlamlı ondalık hane sayısı ("10.555" → 3, "10.500" → 1, "10" → 0). */
export function fractionDigits(normalized: string): number {
  const i = normalized.indexOf('.');
  if (i < 0) return 0;
  return normalized.slice(i + 1).replace(/0+$/, '').length;
}

/**
 * Formdaki para girişini denetler (yuvarlamaz): boş → null (zorunluluk ayrıca denetlenir), okunamaz →
 * "errors.invalid_number", kuruştan fazla hane ("10,555", "1.000,005") → "errors.money_scale". Geçerliyse null.
 * Miktar, oran ve stok birim maliyeti gibi bilerek daha çok hane alan alanlarda kullanılmaz.
 */
export function moneyInputError(input: string | null | undefined): 'errors.invalid_number' | 'errors.money_scale' | null {
  if (input === null || input === undefined || !input.trim()) return null;
  const n = parseDecimalInput(input);
  if (n === null) return 'errors.invalid_number';
  return fractionDigits(n) > MONEY_SCALE ? 'errors.money_scale' : null;
}

/**
 * Kayıtlı "1500.5" değerini forma yazılacak metne çevirir: Türkçede "1.500,50", İngilizcede "1500.50".
 * Boş değer boş metin olur. En az `places` hane yazılır (para: 2, miktar: 0); fazlası korunur.
 */
export function formatDecimalInput(value: string | number | null | undefined, locale: string, places = 2): string {
  if (value === null || value === undefined || value === '') return '';
  let text: string;
  try {
    const f = fx(value);
    text = fxText(f, Math.max(places, f.s));
  } catch {
    return String(value);
  }
  const [int, frac] = text.split('.') as [string, string | undefined];
  if (locale !== 'tr') return text;
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${grouped}${frac !== undefined ? `,${frac}` : ''}`;
}

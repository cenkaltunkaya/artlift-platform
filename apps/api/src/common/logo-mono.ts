import { loadSharp } from './thumbnail.js';

/** Koyu zemindeki logonun rengi: gözü almayan kırık beyaz (koyu temadaki yazı rengiyle aynı). */
const INK = { r: 0xe6, g: 0xe8, b: 0xec };
/** Beyazdan bu kadar uzak renk tam dolu sayılır; arası kenar yumuşatmasıdır. */
const SOLID = 110;

/**
 * Yüklenen logonun koyu zemin hali (Cenk 25.12.2026: koyu zeminde logonun arkasında beyaz kutu olmasın). Beyaz yerler
 * saydam olur, kalan her şey tek renk kırık beyaza boyanır: "art" kırık beyaz, "lift" kutusu kırık beyaz, içindeki
 * harfler boşluk. Zaten saydam zeminli beyaz logo olduğu gibi kırık beyaza çevrilir. Logonun tamamı renkli bir blok ise
 * (ayıklanacak zemin yok) null döner; çağıran özgün logoyu verir.
 */
export async function monoLogo(input: Buffer): Promise<Buffer | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  const { data, info } = await sharp(input, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = info.width * info.height;
  let shape = 0; // saydamlıktan gelen doluluk
  let ink = 0; // beyaz olmayan doluluk
  const cover = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    const alpha = data[o + 3]!;
    const distance = 255 - Math.min(data[o]!, data[o + 1]!, data[o + 2]!);
    cover[i] = Math.round(alpha * Math.min(1, distance / SOLID));
    shape += alpha;
    ink += cover[i]!;
  }
  const full = pixels * 255;
  const whiteArt = ink < full * 0.01;
  if (whiteArt && (shape < full * 0.01 || shape > full * 0.9)) return null; // boş ya da düz beyaz görsel
  if (ink > full * 0.9) return null;
  const out = Buffer.alloc(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    out[o] = INK.r;
    out[o + 1] = INK.g;
    out[o + 2] = INK.b;
    out[o + 3] = whiteArt ? data[o + 3]! : cover[i]!;
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

/**
 * Parmakla atılan imzayı yerel modül gerektirmeden PNG'ye çevirir (sunucu ve PDF PNG/JPEG bekler).
 * Çizgiler beyaz zemin üstüne siyah olarak gri tonlu (8 bit) bir görüntüye işlenir; sıkıştırma için
 * sabit Huffman kodlu deflate ve yalnız "bir önceki bayt" tekrarı (RLE) kullanılır: imza görüntüsünün
 * neredeyse tamamı beyaz olduğundan dosya birkaç KB'a iner.
 */

/** Bir çizgi: ekran noktaları [x, y, x, y, ...] (imza alanının sol üst köşesine göre, mantıksal piksel). */
export type Stroke = number[];
export type Signature = { width: number; height: number; strokes: Stroke[] };

export const hasInk = (s: Signature | null | undefined): s is Signature => !!s && s.strokes.some((x) => x.length >= 2);

/** Çizgileri `scale` katı çözünürlükte gri tonlu piksel dizisine işler (0 = siyah, 255 = beyaz). */
export function rasterize(sig: Signature, scale = 2, lineWidth = 2.4): { width: number; height: number; pixels: Uint8Array } {
  const width = Math.max(1, Math.round(sig.width * scale));
  const height = Math.max(1, Math.round(sig.height * scale));
  const pixels = new Uint8Array(width * height).fill(255);
  const r = (lineWidth * scale) / 2;
  const r2 = r * r;
  const dot = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) pixels[y * width + x] = 0;
      }
  };
  for (const st of sig.strokes) {
    if (st.length < 2) continue;
    let px = st[0]! * scale;
    let py = st[1]! * scale;
    dot(px, py);
    for (let i = 2; i + 1 < st.length; i += 2) {
      const x = st[i]! * scale;
      const y = st[i + 1]! * scale;
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / Math.max(0.5, r / 2)));
      for (let k = 1; k <= steps; k++) dot(px + ((x - px) * k) / steps, py + ((y - py) * k) / steps);
      px = x;
      py = y;
    }
  }
  return { width, height, pixels };
}

// ---- deflate (sabit Huffman + uzaklık 1 tekrarları) ----

class BitWriter {
  private out: number[] = [];
  private cur = 0;
  private n = 0;
  /** Değeri en düşük bitten başlayarak yazar (deflate ek bitleri ve başlık). */
  bits(value: number, count: number) {
    for (let i = 0; i < count; i++) {
      this.cur |= ((value >>> i) & 1) << this.n;
      if (++this.n === 8) {
        this.out.push(this.cur);
        this.cur = 0;
        this.n = 0;
      }
    }
  }
  /** Huffman kodu: en yüksek bitten başlayarak yazılır. */
  code(value: number, count: number) {
    for (let i = count - 1; i >= 0; i--) this.bits((value >>> i) & 1, 1);
  }
  finish() {
    if (this.n > 0) this.out.push(this.cur);
    return Uint8Array.from(this.out);
  }
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];

function litLen(w: BitWriter, sym: number) {
  if (sym <= 143) w.code(0x30 + sym, 8);
  else if (sym <= 255) w.code(0x190 + (sym - 144), 9);
  else if (sym <= 279) w.code(sym - 256, 7);
  else w.code(0xc0 + (sym - 280), 8);
}

function writeLength(w: BitWriter, len: number) {
  let i = LEN_BASE.length - 1;
  while (LEN_BASE[i]! > len) i--;
  litLen(w, 257 + i);
  if (LEN_EXTRA[i]) w.bits(len - LEN_BASE[i]!, LEN_EXTRA[i]!);
  w.code(0, 5); // uzaklık kodu 0 = 1 bayt geri
}

export function deflateRle(data: Uint8Array): Uint8Array {
  const w = new BitWriter();
  w.bits(1, 1); // son blok
  w.bits(1, 2); // sabit Huffman
  let i = 0;
  while (i < data.length) {
    const b = data[i]!;
    litLen(w, b);
    i++;
    let run = 0;
    while (i + run < data.length && data[i + run] === b && run < 258) run++;
    if (run >= 3) {
      writeLength(w, run);
      i += run;
    }
  }
  litLen(w, 256);
  return w.finish();
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array) {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): number[] {
  const td = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
  td.set(data, 4);
  return [...u32(data.length), ...td, ...u32(crc32(td))];
}

/** Gri tonlu (8 bit) PNG. */
export function encodeGrayPng(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0; // satır süzgeci: yok
    raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const deflated = deflateRle(raw);
  const z = new Uint8Array(2 + deflated.length + 4);
  z[0] = 0x78;
  z[1] = 0x01;
  z.set(deflated, 2);
  z.set(u32(adler32(raw)), 2 + deflated.length);
  const ihdr = Uint8Array.from([...u32(width), ...u32(height), 8, 0, 0, 0, 0]);
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', ihdr), ...chunk('IDAT', z), ...chunk('IEND', new Uint8Array(0))]);
}

export function signatureToPng(sig: Signature): Uint8Array {
  const { width, height, pixels } = rasterize(sig);
  return encodeGrayPng(width, height, pixels);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    s += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    s += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    s += c === undefined ? '=' : B64[c & 63]!;
  }
  return s;
}

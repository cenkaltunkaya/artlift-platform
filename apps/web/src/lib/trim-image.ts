/**
 * Logodaki boş beyaz/şeffaf kenarları kırpar. Kare bir görselin ortasına konmuş
 * yatay logolar panelde ve PDF'te küçücük görünmesin diye yüklemeden önce çalışır.
 * Kırpılacak bir şey yoksa ya da tarayıcı desteklemiyorsa dosyayı olduğu gibi döner.
 */
export async function trimImageMargins(file: File, { threshold = 245, paddingRatio = 0.04 } = {}): Promise<File> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return file;
  }
  const { width: w, height: h } = bmp;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return file;
  ctx.drawImage(bmp, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const blank = data[i + 3]! < 16 || (data[i]! >= threshold && data[i + 1]! >= threshold && data[i + 2]! >= threshold);
      if (!blank) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return file;
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * paddingRatio);
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const cw = Math.min(w, maxX + pad + 1) - x0;
  const ch = Math.min(h, maxY + pad + 1) - y0;
  // Kayda değer bir boşluk yoksa dokunma.
  if (cw * ch > w * h * 0.85) return file;
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d')!.drawImage(canvas, x0, y0, cw, ch, 0, 0, cw, ch);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.png', { type: 'image/png' });
}

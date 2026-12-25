import { Logger } from '@nestjs/common';

/**
 * Denetim 24.12.2026 (web-kod-21, mimari-15): liste ve kayıt sayfalarındaki küçük fotoğraf kutuları için küçük önizleme.
 * Fotoğraf adresine `?w=320` eklenince sunucu aynı yetki denetiminden sonra küçültülmüş WebP kopyayı gönderir.
 * Kopya istek anında bellekte üretilir ve diske YAZILMAZ: asıl dosya değişmez, sahipsiz dosya taraması ve yedek etkilenmez.
 */
export const THUMB_WIDTH = 320;
const THUMB_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Çözülmüş görüntü sınırı (küçük dosyada dev boyut bildiren "sıkıştırma bombası" belleği doldurmasın). */
const MAX_PIXELS = 50_000_000;

const logger = new Logger('Onizleme');

type Sharp = typeof import('sharp').default;
let loading: Promise<Sharp | null> | undefined;
/** Kitaplık ilk istekte yüklenir; bu makinede çalışmıyorsa program yine açılır ve asıl fotoğraf gönderilir. */
export function loadSharp() {
  loading ??= import('sharp')
    .then(({ default: sharp }) => {
      // Sunucu küçük: görsel başına tek iş parçacığı, bellekte görüntü önbelleği yok.
      sharp.concurrency(1);
      sharp.cache(false);
      return sharp;
    })
    .catch((e: unknown) => {
      logger.error(`görsel kitaplığı yüklenemedi, asıl fotoğraflar gönderilecek: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    });
  return loading;
}

/** İstek küçük önizleme mi istiyor? Yalnız tek boy kabul edilir; başka değerler yok sayılır (asıl dosya gider). */
export const wantsThumbnail = (w: unknown, mime: unknown) => w === String(THUMB_WIDTH) && typeof mime === 'string' && THUMB_MIMES.has(mime.split(';')[0]!.trim());

/** Küçük WebP kopya; üretilemezse (bozuk dosya, kitaplık yok) ya da asıldan küçük çıkmazsa `null`. */
export async function thumbnail(source: Buffer): Promise<Buffer | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const out = await sharp(source, { limitInputPixels: MAX_PIXELS })
      .rotate() // telefonun yön bilgisi uygulanır; konum dahil diğer üst bilgiler kopyaya geçmez
      .resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: 'outside', withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer();
    return out.length < source.length ? out : null;
  } catch (e) {
    logger.warn(`önizleme üretilemedi: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

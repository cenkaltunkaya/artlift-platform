import type { Response } from 'express';
import { thumbnail, wantsThumbnail } from './thumbnail.js';

/**
 * Content-Disposition başlığı. HTTP başlığına ASCII dışı karakter (ş, ı, ğ, İ...) yazılamaz; Node bu durumda hata atar
 * ve istek 500 döner (kullanıcı denemesi: "Yeşilvadi" carisinin ekstre PDF'i). Bu yüzden `filename` ASCII karşılıkla,
 * asıl ad RFC 6266/5987 `filename*` ile (UTF-8, yüzde kodlu) gönderilir.
 */
export function contentDisposition(type: 'inline' | 'attachment', filename: string) {
  const ascii =
    filename
      .replace(/[ıİ]/g, (c) => (c === 'ı' ? 'i' : 'I'))
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_') || 'file';
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Bellekte üretilen PDF'i tarayıcıda açılacak biçimde gönderir. */
export function sendPdf(res: Response, buffer: Buffer, filename: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition('inline', filename));
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}

/** Depodaki dosyayı akışla gönderir (ad verilirse indirme olarak). */
export function sendFile(res: Response, f: { mime: string; stream: NodeJS.ReadableStream }, name?: string) {
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (name) res.setHeader('Content-Disposition', contentDisposition('attachment', name));
  pipeFile(res, f.stream);
}

/** Bellekte üretilen dosyayı indirme olarak gönderir (rapor Excel'i). Önbelleğe alınmaz: kişisel veri içerebilir. */
export function sendDownload(res: Response, buffer: Buffer, filename: string, mime: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', contentDisposition('attachment', filename));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

/**
 * Denetim 24.12.2026 (guvenlik-26): depodaki dosya akışını yanıta bağlar. Dosya kayıtta var ama diskte yoksa (disk
 * sorunu, yarım geri yükleme) akış "error" olayı verir; dinleyen olmayınca Node süreci tamamen kapanıyor ve o anda
 * çalışan herkesin işi yarıda kalıyordu. Artık yalnız bu istek "dosya bulunamadı" (404) alır, program çalışmaya devam eder.
 *
 * Fotoğraf adresi `?w=320` ile istenmişse küçük önizleme gönderilir (`thumbnail.ts`). Buraya gelen istek yetki
 * denetiminden geçmiştir; önizleme asıl dosyayla aynı kurala bağlıdır.
 */
export function pipeFile(res: Response, stream: NodeJS.ReadableStream) {
  const fail = (e: NodeJS.ErrnoException) => {
    // eslint-disable-next-line no-console
    console.error(`[dosya] okunamadı: ${e.code ?? e.message}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    for (const h of ['Content-Type', 'Content-Disposition', 'Cache-Control', 'Content-Length']) res.removeHeader(h);
    res.status(404).json({ code: 'FILE_MISSING', messageKey: 'errors.file_missing' });
  };
  if (wantsThumbnail(res.req.query.w, res.getHeader('Content-Type'))) {
    sendThumbnail(res, stream).catch(fail);
    return;
  }
  stream.once('error', fail);
  stream.pipe(res);
}

async function sendThumbnail(res: Response, stream: NodeJS.ReadableStream) {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const source = Buffer.concat(chunks);
  const small = await thumbnail(source);
  if (small) res.setHeader('Content-Type', 'image/webp');
  res.end(small ?? source);
}

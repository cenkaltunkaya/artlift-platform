import type { Response } from 'express';

/** Depodaki dosyayı akışla gönderir (ad verilirse indirme olarak). */
export function sendFile(res: Response, f: { mime: string; stream: NodeJS.ReadableStream }, name?: string) {
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (name) res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name)}"`);
  f.stream.pipe(res);
}

/** Bellekte üretilen dosyayı indirme olarak gönderir (rapor Excel'i). Önbelleğe alınmaz: kişisel veri içerebilir. */
export function sendDownload(res: Response, buffer: Buffer, filename: string, mime: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

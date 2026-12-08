/** İzin verilen resim türleri ve uzantıları. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Uzantı/başlık kandırmacasına karşı dosyanın ilk baytları kontrol edilir. */
export function matchesImageSignature(buf: Buffer, mime: string): boolean {
  if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/webp') return buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  return false;
}

export type UploadedFile = { buffer: Buffer; mimetype: string; size: number; originalname: string; fieldname?: string };

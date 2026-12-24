import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { thumbnail, wantsThumbnail } from './thumbnail.js';

describe('küçük önizleme (web-kod-21)', () => {
  it('yalnız tek boy ve fotoğraf türleri kabul edilir', () => {
    expect(wantsThumbnail('320', 'image/jpeg')).toBe(true);
    expect(wantsThumbnail('320', 'image/png; charset=x')).toBe(true);
    for (const [w, m] of [['640', 'image/jpeg'], [undefined, 'image/jpeg'], [['320'], 'image/jpeg'], ['320', 'application/pdf'], ['320', 'image/svg+xml'], ['320', undefined]] as const) expect(wantsThumbnail(w, m)).toBe(false);
  });

  it('telefonun yön bilgisi uygulanır, üst bilgi (konum) kopyaya geçmez', async () => {
    const src = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 30 } } })
      .withExif({ IFD0: { Copyright: 'gizli' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const out = await sharp((await thumbnail(src))!).metadata();
    expect([out.width, out.height]).toEqual([320, 480]);
    expect(out.exif).toBeUndefined();
  });

  it('bozuk dosyada null döner (çağıran asıl dosyayı gönderir)', async () => {
    expect(await thumbnail(Buffer.from('fotoğraf değil'))).toBeNull();
  });

  it('görsel kitaplığı bu makinede yüklenemezse program çalışır, null döner', async () => {
    vi.resetModules();
    vi.doMock('sharp', () => {
      throw new Error('yüklenemedi');
    });
    const fresh = await import('./thumbnail.js');
    expect(await fresh.thumbnail(Buffer.from('x'))).toBeNull();
    vi.doUnmock('sharp');
  });
});

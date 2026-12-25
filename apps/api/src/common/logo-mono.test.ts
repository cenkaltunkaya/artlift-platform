import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { monoLogo } from './logo-mono.js';

const box = (w: number, h: number, color: string) => sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer();
async function pixel(png: Buffer, x: number, y: number) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return Array.from(data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4));
}

describe('monoLogo (koyu zemin logosu)', () => {
  it('beyaz zemin ve kutunun içindeki beyaz saydam olur; siyah ve mavi aynı kırık beyaza döner', async () => {
    const logo = await sharp(await box(100, 40, '#ffffff'))
      .composite([
        { input: await box(20, 20, '#231f20'), left: 10, top: 10 },
        { input: await box(40, 30, '#3e6cbd'), left: 50, top: 5 },
        { input: await box(10, 10, '#ffffff'), left: 65, top: 15 },
      ])
      .flatten({ background: '#fff' })
      .png()
      .toBuffer();
    const out = (await monoLogo(logo))!;
    expect((await pixel(out, 2, 2))[3]).toBe(0);
    expect((await pixel(out, 70, 20))[3]).toBe(0);
    expect(await pixel(out, 20, 20)).toEqual([0xe6, 0xe8, 0xec, 255]);
    expect(await pixel(out, 55, 10)).toEqual([0xe6, 0xe8, 0xec, 255]);
  });
  it('saydam zeminli beyaz logo kaybolmaz', async () => {
    const logo = await sharp(await box(100, 40, '#00000000')).composite([{ input: await box(20, 20, '#ffffff'), left: 10, top: 10 }]).png().toBuffer();
    const out = (await monoLogo(logo))!;
    expect(await pixel(out, 20, 20)).toEqual([0xe6, 0xe8, 0xec, 255]);
    expect((await pixel(out, 80, 20))[3]).toBe(0);
  });
  it('tamamı renkli blok logoda null (özgün logo kullanılır)', async () => {
    expect(await monoLogo(await box(50, 50, '#3e6cbd'))).toBeNull();
    expect(await monoLogo(await box(50, 50, '#ffffff'))).toBeNull();
  });
});

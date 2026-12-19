import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { deflateRle, encodeGrayPng, hasInk, rasterize, signatureToPng, toBase64 } from './signature-png';

describe('imza PNG', () => {
  it('deflate çıktısı zlib ile birebir açılır', () => {
    const data = new Uint8Array(5000);
    for (let i = 0; i < data.length; i++) data[i] = i % 700 < 600 ? 255 : (i * 7) % 256;
    const z = Uint8Array.from([0x78, 0x01, ...deflateRle(data)]);
    const back = inflateSync(Buffer.from(z), { finishFlush: 2 });
    expect(Buffer.compare(back, Buffer.from(data))).toBe(0);
  });

  it('PNG imzası, boyut ve piksel verisi doğru; dosya küçük', () => {
    const sig = { width: 300, height: 120, strokes: [[10, 10, 290, 110], [20, 100, 150, 20, 280, 90]] };
    const png = signatureToPng(sig);
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const buf = Buffer.from(png);
    expect(buf.readUInt32BE(16)).toBe(600);
    expect(buf.readUInt32BE(20)).toBe(240);
    const idatLen = buf.readUInt32BE(33);
    expect(buf.toString('ascii', 37, 41)).toBe('IDAT');
    const raw = inflateSync(buf.subarray(41, 41 + idatLen));
    const { pixels } = rasterize(sig);
    expect(raw.length).toBe((600 + 1) * 240);
    for (let y = 0; y < 240; y += 37) expect(Buffer.compare(raw.subarray(y * 601 + 1, (y + 1) * 601), Buffer.from(pixels.subarray(y * 600, (y + 1) * 600)))).toBe(0);
    expect(pixels.some((p) => p === 0)).toBe(true);
    expect(png.length).toBeLessThan(40_000);
  });

  it('boş imza mürekkepsiz sayılır; base64 doğru', () => {
    expect(hasInk({ width: 1, height: 1, strokes: [[1]] })).toBe(false);
    expect(hasInk(null)).toBe(false);
    const bytes = encodeGrayPng(2, 2, new Uint8Array([0, 255, 255, 0]));
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  });
});

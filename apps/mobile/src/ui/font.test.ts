import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FONT, setFontsReady, withBrandFont } from './font';

const root = join(__dirname, '..', '..');

describe('marka-10 — uygulamada web ile aynı yazı tipi', () => {
  afterEach(() => setFontsReady(false));
  it('kalınlık yazı dosyasına çevrilir, fontWeight kalmaz', () => {
    setFontsReady(true);
    expect(withBrandFont({ fontSize: 14, fontWeight: '700' })).toEqual({ fontSize: 14, fontFamily: FONT.semibold });
    expect(withBrandFont({ fontWeight: '500' })).toEqual({ fontFamily: FONT.regular });
    expect(withBrandFont<{ color: string; fontWeight?: string }>({ color: 'red' })).toEqual({ color: 'red', fontFamily: FONT.regular });
    expect(withBrandFont<{ color: string; fontWeight?: string }>({ color: 'red' }, true)).toEqual({ color: 'red' });
  });
  it('yazı tipi yüklenemediyse telefonun kendi yazı tipi ve kalınlığı kalır', () => {
    expect(withBrandFont({ fontWeight: '600' })).toEqual({ fontWeight: '600' });
  });
  it('dosyalar TrueType, lisans yanında', () => {
    for (const f of Object.values(FONT)) expect(readFileSync(join(root, 'assets/fonts', `${f}.ttf`)).readUInt32BE(0)).toBe(0x00010000);
    expect(readFileSync(join(root, 'assets/fonts/OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  });
  it('ekranlar metni react-native yerine ortak bileşenden alır', () => {
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith('.tsx') ? [join(d, f)] : []));
    const bad = [...files(join(root, 'app')), ...files(join(root, 'src'))]
      .filter((f) => !/ui\/(text|keyboard)\.tsx$/.test(f))
      .filter((f) => [...readFileSync(f, 'utf8').matchAll(/import \{([^}]*)\} from 'react-native';/g)].some((m) => /(^|[\s,])(Text|TextInput)([\s,]|$)/.test(m[1]!)));
    expect(bad).toEqual([]);
  });
});

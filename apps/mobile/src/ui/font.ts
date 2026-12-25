/**
 * marka-10 — web ile aynı yazı ailesi (IBM Plex Sans; SIL OFL, `assets/fonts/OFL.txt`). Dosyalar `apps/api/assets/fonts`
 * içindeki WOFF'ların açılmış (içeriği aynı) TTF hâlidir: Android WOFF okumaz. İki kalınlık vardır (400 ve 600; ortak
 * dosya da 700/800'ü kullanmaz). Yüklenemezse telefonun kendi yazı tipiyle devam edilir.
 */
export const FONT = { regular: 'IBMPlexSans-Regular', semibold: 'IBMPlexSans-SemiBold' } as const;

let ready = false;
export const setFontsReady = (v: boolean) => {
  ready = v;
};

type Weighted = { fontWeight?: string | number; fontFamily?: string };

/**
 * Kalınlığı yazı dosyasına çevirir. `fontWeight` bilerek silinir: özel yazı tipinde bırakılırsa Android yapay kalınlaştırır,
 * iOS ailenin başka dosyasını seçer. `nested`: kalınlık vermeyen iç metin dıştakinin yazı tipini korur.
 */
export function withBrandFont<S extends Weighted>(style: S, nested = false): S {
  if (!ready || style.fontFamily) return style;
  const { fontWeight, ...rest } = style;
  if (fontWeight === undefined && nested) return style;
  const n = fontWeight === 'bold' ? 700 : fontWeight === 'normal' || fontWeight === undefined ? 400 : Number(fontWeight);
  return { ...rest, fontFamily: n >= 600 ? FONT.semibold : FONT.regular } as unknown as S;
}

/** Gezinme başlığı (yerel başlık çubuğu `Text` bileşenini kullanmaz). */
export const headerTitleStyle = (): { fontFamily?: string; fontWeight?: '600' } => withBrandFont({ fontWeight: '600' as const });

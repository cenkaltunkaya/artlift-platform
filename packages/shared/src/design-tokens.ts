/**
 * Aşama 14 (mimari M.1): tasarım belirteçleri — saf sabitler. TEK KAYNAK (denetim 24.12.2026, marka-22): telefon
 * uygulaması ve belgeler (PDF) doğrudan bunları okur; web'in `globals.css` dosyasındaki değerler bunlarla aynı olmak
 * zorundadır ve `design-tokens.sync.test.ts` bir fark oluşursa kırılır (renk burada ve orada birlikte değiştirilir).
 * Marka rengi firma ayarından gelir (`brand` varsayılandır); firmaya göre renkler için `themeColors`.
 */
export const DESIGN_TOKENS = {
  light: {
    brand: '#3e6cbd',
    brandStrong: '#2f5597',
    brandSoft: '#eef2f9',
    /** Marka renginin yazı/bağlantı tonu (açık renkli firmada koyulaştırılmış; bkz. brandTextColor). */
    brandText: '#3e6cbd',
    ink: '#231f20',
    night: '#231f20',
    surface: '#ffffff',
    canvas: '#f5f6f8',
    line: '#e3e6eb',
    muted: '#5f6a7e',
    danger: '#c4320a',
    dangerSoft: '#fef0eb',
    success: '#127a4b',
    successSoft: '#e9f7ef',
    warning: '#a15c07',
    warningSoft: '#fdf4e3',
    info: '#35577f',
    infoSoft: '#eaf0f6',
    onBrand: '#ffffff',
  },
  dark: {
    brand: '#5b86d4',
    brandStrong: '#8eaee6',
    brandSoft: '#1f2a3d',
    brandText: '#7898d1',
    ink: '#e6e8ec',
    night: '#0f1114',
    surface: '#1a1d22',
    canvas: '#121417',
    line: '#2c3139',
    muted: '#9aa3b0',
    danger: '#f0704c',
    dangerSoft: '#3a1f18',
    success: '#4cc48a',
    successSoft: '#15291f',
    warning: '#e3a84a',
    warningSoft: '#332811',
    info: '#9db8dc',
    infoSoft: '#1d2633',
    onBrand: '#ffffff',
  },
  label: { GREEN: '#2e9b4f', BLUE: '#2f6fd6', YELLOW: '#e2b200', RED: '#d33b32', NONE: '#98a2b3' },
  /** Boşluk ölçeği (px). */
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  /** Köşe (px): web ile aynı kademeler (marka-10/21): küçük 6 (rozet, onay kutusu), düğme/alan 8, kart 12. */
  radius: { sm: 6, md: 8, lg: 12, pill: 999 },
  /**
   * Yazı ölçeği (px) — yedi kademe, web ile aynı (marka-09/10): 12, 14, 16, 18, 20, 24, 28. 12'nin altı yoktur;
   * 13 ve 15 gibi ara boylar yeni kodda kullanılmaz. Sahada eldivenle kullanım için gövde 16'dan küçük olmaz.
   */
  font: { xs: 12, sm: 14, md: 16, lg: 18, xl: 20, xxl: 24, display: 28 },
  /** Kalınlık: başlık ve düğme 600 (web ile aynı); 700/800 kullanılmaz. */
  weight: { regular: '400', medium: '500', semibold: '600' },
  /** En küçük dokunma alanı (px). */
  touch: 48,
} as const;
export type ColorScheme = keyof Pick<typeof DESIGN_TOKENS, 'light' | 'dark'>;
export type ThemeColors = { [K in keyof (typeof DESIGN_TOKENS)['light']]: string };

/** WCAG göreli parlaklık (#RRGGBB). Geçersiz renkte null. */
export function relativeLuminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Marka renginin üstündeki yazı rengi: beyaz yeterince okunuyorsa (≥ 4,5:1) beyaz, değilse hangisi daha
 * okunaklıysa o (açık sarı, açık yeşil gibi renklerde koyu yazı).
 */
export function onBrandColor(hex: string): string {
  const l = relativeLuminance(hex);
  if (l === null) return DESIGN_TOKENS.light.onBrand;
  const white = contrastRatio(l, 1);
  if (white >= 4.5) return '#ffffff';
  const dark = contrastRatio(l, relativeLuminance(DESIGN_TOKENS.light.ink)!);
  return dark > white ? DESIGN_TOKENS.light.ink : '#ffffff';
}

/** Ayar ekranı uyarısı: renk ne beyaz ne koyu yazıyla rahat okunuyorsa (en iyi karşıtlık 4,5:1'in altında). */
export function brandColorHardToRead(hex: string): boolean {
  const l = relativeLuminance(hex);
  if (l === null) return false;
  return Math.max(contrastRatio(l, 1), contrastRatio(l, relativeLuminance(DESIGN_TOKENS.light.ink)!)) < 4.5;
}

const hexToRgb = (hex: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? [0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16)) as [number, number, number] : null;
};
const rgbToHex = (rgb: readonly number[]) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
const mixRgb = (a: readonly number[], b: readonly number[], t: number) => a.map((c, i) => c + (b[i]! - c) * t);

/**
 * Marka renginin YAZI tonu (denetim 24.12.2026, marka-13/14): marka rengi bağlantı ve renkli yazı olarak da
 * kullanılır; sarı/turuncu gibi açık renkler beyaz zeminde, koyu renkler koyu temada okunmaz. Renk, zeminle
 * (ve üstüne marka renginin hafif tonu binmiş kutuyla) en az 4,5:1 olana kadar açık temada koyulaştırılır,
 * koyu temada açılır; zaten okunuyorsa aynen döner. Geçersiz renkte varsayılan marka rengi kullanılır.
 */
export function brandTextColor(hex: string, scheme: ColorScheme = 'light'): string {
  const t = DESIGN_TOKENS[scheme];
  const brand = hexToRgb(hex) ?? hexToRgb(DESIGN_TOKENS.light.brand)!;
  const surface = hexToRgb(t.surface)!;
  // En zor zemin: marka renginin hafif tonu (açıkta %10, koyuda %22; globals.css brand-soft ile aynı oran).
  const soft = relativeLuminance(rgbToHex(mixRgb(surface, brand, scheme === 'light' ? 0.1 : 0.22)))!;
  const target = hexToRgb(scheme === 'light' ? '#000000' : '#ffffff')!;
  for (let step = 0; step <= 20; step++) {
    const candidate = rgbToHex(mixRgb(brand, target, step / 20));
    if (contrastRatio(relativeLuminance(candidate)!, soft) >= 4.5) return candidate;
  }
  return scheme === 'light' ? t.ink : '#ffffff';
}

/** Ayar ekranı bilgisi: seçilen renk yazı olarak okunmadığı için bağlantılarda koyu tonu kullanılacak mı? */
export const brandTextAdjusted = (hex: string) => hexToRgb(hex) !== null && brandTextColor(hex).toLowerCase() !== `#${hex.trim().replace(/^#/, '').toLowerCase()}`;

/**
 * Firmanın marka rengine göre tema renkleri (marka-10): telefon uygulaması Ayarlar'da seçilen rengi kullanır.
 * Renk yoksa/bozuksa varsayılan belirteçler döner. Koyu temada dolgu rengi de okunaklı tona açılır.
 */
export function themeColors(scheme: ColorScheme, brandHex?: string | null): ThemeColors {
  const base = DESIGN_TOKENS[scheme];
  const rgb = brandHex ? hexToRgb(brandHex) : null;
  if (!rgb || rgbToHex(rgb) === DESIGN_TOKENS.light.brand) return base;
  const surface = hexToRgb(base.surface)!;
  const brand = scheme === 'light' ? rgbToHex(rgb) : brandTextColor(rgbToHex(rgb), 'dark');
  const b = hexToRgb(brand)!;
  return {
    ...base,
    brand,
    brandStrong: rgbToHex(mixRgb(b, scheme === 'light' ? [0, 0, 0] : [255, 255, 255], scheme === 'light' ? 0.18 : 0.3)),
    brandSoft: rgbToHex(mixRgb(surface, rgb, scheme === 'light' ? 0.1 : 0.22)),
    brandText: brandTextColor(rgbToHex(rgb), scheme),
    onBrand: onBrandColor(brand),
  };
}

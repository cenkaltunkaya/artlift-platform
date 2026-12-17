/**
 * Aşama 14 (mimari M.1): tasarım belirteçleri — saf sabitler. Web'deki `globals.css` değerlerinin aynısıdır; mobil
 * uygulama doğrudan bunları kullanır. Marka rengi firma ayarından gelebilir (`brand` varsayılandır).
 * Web'in Tailwind ayarının bu dosyayı okuması ayrı iştir (web-gelistirici).
 */
export const DESIGN_TOKENS = {
  light: {
    brand: '#3e6cbd',
    brandStrong: '#2f5597',
    brandSoft: '#eef2f9',
    ink: '#231f20',
    night: '#231f20',
    surface: '#ffffff',
    canvas: '#f5f6f8',
    line: '#e3e6eb',
    muted: '#667085',
    danger: '#c4320a',
    dangerSoft: '#fef0eb',
    success: '#127a4b',
    successSoft: '#e9f7ef',
    warning: '#a15c07',
    warningSoft: '#fdf4e3',
    onBrand: '#ffffff',
  },
  dark: {
    brand: '#5b86d4',
    brandStrong: '#8eaee6',
    brandSoft: '#1f2a3d',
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
    onBrand: '#ffffff',
  },
  label: { GREEN: '#2e9b4f', BLUE: '#2f6fd6', YELLOW: '#e2b200', RED: '#d33b32', NONE: '#98a2b3' },
  /** Boşluk ölçeği (px). */
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  radius: { sm: 6, md: 10, lg: 14, pill: 999 },
  /** Yazı boyları (px). Sahada eldivenle kullanım için gövde 16'dan küçük olmaz. */
  font: { xs: 12, sm: 14, md: 16, lg: 18, xl: 22, xxl: 28 },
  /** En küçük dokunma alanı (px). */
  touch: 48,
} as const;
export type ColorScheme = keyof Pick<typeof DESIGN_TOKENS, 'light' | 'dark'>;
export type ThemeColors = { [K in keyof (typeof DESIGN_TOKENS)['light']]: string };

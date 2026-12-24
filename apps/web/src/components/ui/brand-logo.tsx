import { cn } from '@/lib/cn';

/**
 * Firma logosu (denetim 24.12.2026, marka-01/02/03). Logonun her yerde aynı kurallarla kullanılması için tek parça:
 *  - Ayarlar > Logo'dan yüklenen logo varsa o gösterilir; yoksa yazılımla gelen Artlift logosu.
 *  - Koyu zeminde (yan menü, tablet şeridi, karşılama alanı): yüklenen logo beyaz kutu içinde durur (logonun kendi
 *    renkleri korunur, çevresinde boşluk kalır); hazır logonun beyaz sürümü kutusuz kullanılır.
 *  - Açık zeminde: logo olduğu gibi; koyu temada zemin koyulaştığı için yine beyaz kutuya alınır.
 *  - Boy: `rail` tablet şeridi (en çok 56 px en), `sm` 28 px (telefon üst çubuğu), `md` 40 px (yan menü), `lg` 56 px (giriş/karşılama). Logo hiçbir zaman
 *    esnetilmez (en-boy oranı korunur) ve 24 pikselden kısa gösterilmez.
 */
const HEIGHT = { rail: 'h-auto max-h-9', sm: 'h-7', md: 'h-10', lg: 'h-14' } as const;
const MAX_W = { rail: 'max-w-14', sm: 'max-w-24', md: 'max-w-44', lg: 'max-w-64' } as const;
const BOX = { rail: 'rounded-md bg-white p-1', sm: 'rounded-md bg-white px-1.5 py-0.5', md: 'rounded-lg bg-white px-2 py-1', lg: 'rounded-xl bg-white px-4 py-2.5' } as const;
/** Açık zeminde yalnız koyu temada kutu (sınıflar Tailwind görsün diye açık yazılı). */
const BOX_DARK_THEME = { rail: 'dark:rounded-md dark:bg-white dark:p-1', sm: 'dark:rounded-md dark:bg-white dark:px-1.5 dark:py-0.5', md: 'dark:rounded-lg dark:bg-white dark:px-2 dark:py-1', lg: 'dark:rounded-xl dark:bg-white dark:px-4 dark:py-2.5' } as const;

export function BrandLogo({
  logoUrl,
  name,
  surface,
  size = 'md',
  className,
}: {
  /** Firmanın yüklediği logo (yoksa hazır logo). */
  logoUrl?: string | null;
  name?: string | null;
  surface: 'dark' | 'light';
  size?: keyof typeof HEIGHT;
  className?: string;
}) {
  const base = cn('w-auto shrink-0 object-contain', HEIGHT[size], MAX_W[size]);
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logoUrl} alt={name ?? ''} data-brand-logo="tenant" className={cn(base, surface === 'dark' ? BOX[size] : BOX_DARK_THEME[size], className)} />
    );
  }
  if (surface === 'dark') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src="/logo-white.svg" alt={name ?? 'Artlift'} data-brand-logo="default" className={cn(base, className)} />;
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt={name ?? 'Artlift'} data-brand-logo="default" className={cn(base, 'dark:hidden', className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-white.svg" alt={name ?? 'Artlift'} data-brand-logo="default" className={cn(base, 'hidden dark:block', className)} />
    </>
  );
}

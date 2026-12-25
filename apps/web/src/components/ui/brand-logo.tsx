import { cn } from '@/lib/cn';

/**
 * Firma logosu (denetim 24.12.2026, marka-01/02/03; Cenk 25.12.2026). Logonun her yerde aynı kurallarla kullanılması
 * için tek parça:
 *  - Logonun arkasına hiçbir yerde kutu konmaz.
 *  - Koyu zeminde (yan menü, tablet şeridi, giriş bandı) ve koyu temada: zeminsiz, tek renk kırık beyaz logo. Yüklenen
 *    logonun bu halini sunucu üretir (`public/logo?surface=dark`); hazır logonunki logo-white.svg'dir.
 *  - Açık zeminde: logonun kendi renkleri. Görselin beyaz zemini sayfaya karışır (`mix-blend-multiply`).
 *  - Boy: `rail` tablet şeridi (en çok 56 px en), `sm` 32 px (telefon üst çubuğu, müşteri sayfaları), `md` 40 px (yan
 *    menü), `lg` 56 px (giriş/karşılama). Logo esnetilmez (en-boy oranı korunur).
 */
const SIZE = { rail: 'h-auto max-h-9 max-w-14', sm: 'h-8 max-w-32', md: 'h-10 max-w-44', lg: 'h-14 max-w-64' } as const;

/** Yüklenen logonun koyu zemin adresi. */
export const darkLogoUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}surface=dark`;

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
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const base = cn('w-auto shrink-0 object-contain', SIZE[size]);
  const kind = logoUrl ? 'tenant' : 'default';
  const alt = name ?? (logoUrl ? '' : 'Artlift');
  const dark = logoUrl ? darkLogoUrl(logoUrl) : '/logo-white.svg';
  if (surface === 'dark') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={dark} alt={alt} data-brand-logo={kind} className={cn(base, className)} />;
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoUrl ?? '/logo.svg'} alt={alt} data-brand-logo={kind} className={cn(base, 'mix-blend-multiply dark:hidden', className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dark} alt={alt} data-brand-logo={kind} className={cn(base, 'hidden dark:block', className)} />
    </>
  );
}

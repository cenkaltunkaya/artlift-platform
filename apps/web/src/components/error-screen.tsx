'use client';
import { House, RotateCw, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button, LinkButton } from '@/components/ui/button';

/**
 * Beklenmedik yazılım hatasında gösterilen ekran (denetim 24.12, web-kod-08): tarayıcının beyaz sayfası ve İngilizce
 * "Application error" satırı yerine çevrilmiş açıklama, "Tekrar dene" ve "Ana sayfaya dön". Ana ekran uygulamasında
 * adres çubuğu olmadığından kullanıcı uygulamayı kapatıp açmak zorunda kalmaz.
 */
export function ErrorScreen({ error, reset, full }: { error: Error & { digest?: string }; reset: () => void; /** Panel kabuğu yok: tüm ekranı kaplar. */ full?: boolean }) {
  const t = useTranslations('common');
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" data-testid="error-screen" className={full ? 'flex min-h-dvh flex-col items-center justify-center bg-canvas px-5 py-10 text-center' : 'flex flex-col items-center px-5 py-16 text-center'}>
      <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-danger-soft text-danger ring-1 ring-danger/20">
        <TriangleAlert className="size-7" />
      </span>
      <h1 className="mt-6 text-xl font-semibold tracking-tight sm:text-2xl">{t('crashTitle')}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">{t('crashText')}</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-muted">{t('crashCode', { code: error.digest })}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Button onClick={reset}>
          <RotateCw className="size-4" aria-hidden />
          {t('crashRetry')}
        </Button>
        {/* Tam sayfa yükleme: bozulan istemci durumu da temizlenir. */}
        <LinkButton href="/" variant="secondary" prefetch={false} onClick={(e) => { e.preventDefault(); window.location.assign('/'); }}>
          <House className="size-4" aria-hidden />
          {t('crashHome')}
        </LinkButton>
      </div>
    </div>
  );
}

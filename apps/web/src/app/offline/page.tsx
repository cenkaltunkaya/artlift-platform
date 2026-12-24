'use client';
import { House, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

/**
 * İnternet yokken telefonda saklı olmayan bir sayfa istenince service worker bu sayfayı gösterir
 * (ofis ekranları ve müşteri portalı internet ister). Düğmeler tam sayfa gezinir: önbellekten açılır.
 */
export default function OfflinePage() {
  const t = useTranslations('offline');
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-5 py-10 text-center">
      <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl border border-line bg-surface text-muted shadow-sm">
        <WifiOff className="size-7" />
      </span>
      <h1 className="mt-6 text-xl font-semibold tracking-tight sm:text-2xl">{t('pageTitle')}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">{t('pageText')}</p>
      <div className="mt-6 flex w-full max-w-xs flex-col gap-2">
        <Button className="h-12 text-base" onClick={() => window.location.assign('/')}>
          <House className="size-4" aria-hidden />
          {t('pageHome')}
        </Button>
        <Button variant="secondary" className="h-12" onClick={() => window.location.reload()}>
          {t('pageRetry')}
        </Button>
      </div>
    </main>
  );
}

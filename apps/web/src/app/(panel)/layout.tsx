'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { PanelShell } from '@/components/panel-shell';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { MeProvider, useMeQuery } from '@/lib/session';

/** Oturum gerektiren tüm sayfaların çerçevesi. */
export default function PanelLayout({ children }: { children: ReactNode }) {
  const { data, error, refetch } = useMeQuery();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations('common');

  const needsLogin = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (needsLogin) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (data?.user.mustChangePassword) router.replace(`/change-password?next=${encodeURIComponent(pathname)}`);
    else if (data?.twoFactorSetupRequired) router.replace('/two-factor-setup');
  }, [needsLogin, data, pathname, router]);

  // Oturum bilgisi eldeyken arka plandaki tazeleme hatası (internet gidip geldi, sunucu bir an yanıt vermedi) ekranı
  // kapatmaz: açık form yerinde kalır. Hata ekranı yalnız bilgi hiç alınamadıysa gösterilir (denetim 24.12, web-kod-05).
  if (error && !needsLogin && !data) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-muted">{t('loadFailed')}</p>
        <Button variant="secondary" onClick={() => refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!data || data.user.mustChangePassword || data.twoFactorSetupRequired) {
    return (
      <div className="flex min-h-dvh items-center justify-center" aria-busy="true">
        <span className="size-6 animate-spin rounded-full border-2 border-line border-t-brand" />
        <span className="sr-only">{t('loading')}</span>
      </div>
    );
  }
  return (
    <MeProvider me={data}>
      <PanelShell>{children}</PanelShell>
    </MeProvider>
  );
}

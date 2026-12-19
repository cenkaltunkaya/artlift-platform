'use client';
import { useQuery } from '@tanstack/react-query';
import { Smartphone, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';

/** GET /public/mobile/config (oturumsuz): mağaza bağlantıları henüz yoksa null döner. */
type MobileConfig = { minVersion: string; latestVersion: string; storeUrls: { ios: string | null; android: string | null }; webUrl: string };

export function useMobileConfig() {
  return useQuery({ queryKey: ['public', 'mobile-config'], queryFn: () => api<MobileConfig>('/public/mobile/config'), staleTime: 3_600_000, retry: false });
}

/** Mağaza düğmeleri (App Store / Google Play). Bağlantı tanımlı değilse hiç çizilmez. */
export function StoreLinks({ className, withTitle }: { className?: string; withTitle?: boolean }) {
  const t = useTranslations('appLinks');
  const cfg = useMobileConfig();
  const urls = cfg.data?.storeUrls;
  if (!urls || (!urls.ios && !urls.android)) return null;
  const link = 'flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-night px-4 text-sm font-medium text-white ring-1 ring-white/10 hover:opacity-90';
  const buttons = (
    <div className={cn('flex gap-2', !withTitle && className)}>
      {urls.ios && (
        <a href={urls.ios} className={link} rel="noopener">
          <Smartphone className="size-4" aria-hidden />
          {t('appStore')}
        </a>
      )}
      {urls.android && (
        <a href={urls.android} className={link} rel="noopener">
          <Smartphone className="size-4" aria-hidden />
          {t('googlePlay')}
        </a>
      )}
    </div>
  );
  if (!withTitle) return buttons;
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <p className="text-sm font-medium">{t('download')}</p>
      {buttons}
    </div>
  );
}

const DISMISS_KEY = 'artlift.appNotice.dismissedAt';
const DISMISS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Aşama 14 (Karar 7): web saha ekranları yedek olarak kalır; teknisyene "acil bildirimler için uygulamayı kullanın"
 * uyarısı. Kapatılırsa 7 gün sonra yeniden görünür (telefonda yer kaplamasın diye kısa tutuldu).
 */
export function UseAppNotice() {
  const t = useTranslations('appLinks.notice');
  const tc = useTranslations('common');
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      setHidden(!!at && Date.now() - at < DISMISS_MS);
    } catch {
      setHidden(false);
    }
  }, []);
  if (hidden) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* gizli sekme: yalnız bu açılışta gizlenir */
    }
  };
  return (
    <section aria-labelledby="app-notice-title" data-testid="use-app-notice" className="rounded-2xl border border-brand/25 bg-brand-soft p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand">
          <Smartphone className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="app-notice-title" className="text-[15px] font-semibold text-brand-strong">
            {t('title')}
          </h2>
          <p className="mt-0.5 text-sm text-ink">{t('text')}</p>
        </div>
        <button type="button" onClick={dismiss} aria-label={tc('close')} className="-me-1 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface/60 hover:text-ink">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <StoreLinks className="mt-3" />
    </section>
  );
}

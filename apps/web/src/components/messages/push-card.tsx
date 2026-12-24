'use client';
import { BellOff, BellRing, Share, Smartphone, SquarePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button, LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { isIos, usePush, type PushState } from '@/lib/push';

/** iPhone: Safari'de Paylaş > Ana Ekrana Ekle, sonra uygulamayı ana ekrandan açıp bildirimi aç. */
export function IosInstallHint() {
  const t = useTranslations('push.ios');
  return (
    <div className="rounded-xl border border-brand/20 bg-brand-soft p-4 text-sm text-brand-strong">
      <p className="mb-2 font-semibold">{t('title')}</p>
      <ol className="flex flex-col gap-2">
        <li className="flex items-center gap-2">
          <Share className="size-4 shrink-0" aria-hidden />
          {t('step1')}
        </li>
        <li className="flex items-center gap-2">
          <SquarePlus className="size-4 shrink-0" aria-hidden />
          {t('step2')}
        </li>
        <li className="flex items-center gap-2">
          <Smartphone className="size-4 shrink-0" aria-hidden />
          {t('step3')}
        </li>
      </ol>
    </div>
  );
}

const TONE: Partial<Record<PushState, 'success' | 'warning' | 'danger' | 'neutral'>> = { on: 'success', off: 'warning', denied: 'danger', 'ios-install': 'warning', unsupported: 'neutral', 'not-configured': 'neutral' };

/** Profil > Bildirim tercihlerim: bu cihazda anlık bildirim aç/kapa. */
export function PushDeviceCard() {
  const t = useTranslations('push');
  const p = usePush();
  const toggle = async (on: boolean) => {
    try {
      if (on) await p.enable();
      else await p.disable();
    } catch {
      toast.error(t('failed'));
    }
  };
  return (
    <Card>
      <CardHeader
        icon={<BellRing />}
        title={t('deviceTitle')}
        description={t('deviceText')}
        actions={p.state !== 'loading' && <Badge tone={TONE[p.state]}>{t(`state.${p.state}`)}</Badge>}
      />
      <div className="flex flex-col gap-4 p-5">
        {p.state === 'loading' ? (
          <Skeleton className="h-12" />
        ) : p.state === 'on' ? (
          <>
            <Alert tone="success">{t('onText')}</Alert>
            <div>
              <Button variant="secondary" className="h-12 sm:h-10" loading={p.busy} onClick={() => void toggle(false)}>
                <BellOff className="size-4" aria-hidden />
                {t('disable')}
              </Button>
            </div>
          </>
        ) : p.state === 'off' ? (
          <>
            <p className="text-sm text-muted">{t('offText')}</p>
            <div>
              <Button className="h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm" loading={p.busy} onClick={() => void toggle(true)}>
                <BellRing className="size-5 sm:size-4" aria-hidden />
                {t('enable')}
              </Button>
            </div>
          </>
        ) : p.state === 'ios-install' ? (
          <IosInstallHint />
        ) : (
          <Alert tone={p.state === 'denied' ? 'danger' : 'warning'}>{t(`help.${p.state}`)}</Alert>
        )}
        {isIos() && p.state === 'unsupported' && <IosInstallHint />}
        {p.otherDevices > 0 && <p className="text-[0.8125rem] text-muted">{t('otherDevices', { count: p.otherDevices })}</p>}
      </div>
    </Card>
  );
}

/**
 * Saha ana ekranı: anlık bildirim bu cihazda kapalıysa göze çarpan uyarı. Mahsur kalma bildirimi program kapalıyken
 * yalnızca anlık bildirimle telefona ulaşır.
 */
export function EnablePushBanner() {
  const t = useTranslations('push.banner');
  const p = usePush();
  if (!['off', 'denied', 'ios-install'].includes(p.state)) return null;
  return (
    <section aria-labelledby="push-banner-title" className="mb-6 rounded-2xl border-2 border-danger/40 bg-danger-soft p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-4">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-danger text-white">
          <BellOff className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="push-banner-title" className="text-base font-semibold text-danger">
            {t('title')}
          </h2>
          <p className="mt-0.5 text-sm text-ink">{t(`text.${p.state as 'off'}`)}</p>
        </div>
        {p.state === 'off' ? (
          <Button
            className="h-12 w-full text-base sm:w-auto"
            variant="danger"
            loading={p.busy}
            onClick={() => void p.enable().catch(() => toast.error(t('failed')))}
          >
            <BellRing className="size-5" aria-hidden />
            {t('enable')}
          </Button>
        ) : (
          <LinkButton href="/profile/notifications" variant="danger" className="h-12 w-full text-base sm:w-auto">
            {t('howTo')}
          </LinkButton>
        )}
      </div>
    </section>
  );
}

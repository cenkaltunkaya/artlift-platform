'use client';
import { Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { buttonClass } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/session';

/**
 * "Firmayı ara": tek dokunuşla firmanın telefonunu açar (kullanıcı denemesi 18.12: kapıcı mahsur kalmada numarayı aradı, bulamadı).
 * Firma telefonu Ayarlar'dan gelir; girilmemişse düğme görünmez. Ar-Ge tur 7: mesai dışında Ayarlar'daki gece / nöbet hattı
 * aranır (sunucu `callPhone` olarak seçip verir), o da yoksa firma telefonu.
 */
export function CallCompany({ urgent, className, label }: { urgent?: boolean; className?: string; label?: string }) {
  const t = useTranslations('portal.call');
  const me = useMe();
  const phone = me.tenant.callPhone ?? me.tenant.phone;
  // ekran-portal-01 (24.12.2026 denetim): firma telefonu girilmemişse mahsur anında ekran çıkmaz sokak olmasın; 112 gösterilir.
  if (!phone)
    return urgent ? (
      <a
        href="tel:112"
        data-testid="call-112"
        className={cn('flex min-h-14 items-center justify-center gap-3 rounded-xl bg-danger px-4 text-base font-semibold text-white shadow-sm shadow-danger/30 active:scale-[0.98]', className)}
      >
        <Phone className="size-5 shrink-0" aria-hidden />
        <span>
          {t('emergency')}
          <span className="block text-[0.8125rem] font-normal text-white/85">{t('emergencyHint')}</span>
        </span>
      </a>
    ) : null;
  const tel = `tel:${phone.replace(/[^\d+]/g, '')}`;
  if (urgent)
    return (
      <a
        href={tel}
        className={cn(
          'flex min-h-14 items-center justify-center gap-3 rounded-xl bg-danger px-4 text-base font-semibold text-white shadow-sm shadow-danger/30 active:scale-[0.98]',
          className,
        )}
      >
        <Phone className="size-5 shrink-0" aria-hidden />
        <span>
          {label ?? t('urgent')}
          <span className="block text-[0.8125rem] font-normal text-white/85 tabular-nums">
            {me.tenant.outOfHours && me.tenant.callPhone && me.tenant.callPhone !== me.tenant.phone ? `${t('nightLine')} · ${phone}` : phone}
          </span>
        </span>
      </a>
    );
  return (
    <a href={tel} className={buttonClass({ variant: 'secondary', className: cn('h-11', className) })}>
      <Phone className="size-4" aria-hidden />
      {label ?? t('button')}
    </a>
  );
}

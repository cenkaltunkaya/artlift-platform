'use client';
import { whatsappLink } from '@artlift/shared';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { buttonClass } from '@/components/ui/button';
import { cn } from '@/lib/cn';

/**
 * Kişi rehberi (20.12.2026): Ara / WhatsApp'tan yaz / E-posta gönder. Numara veya e-posta yoksa o düğme çıkmaz.
 * WhatsApp yalnız sohbeti açar, mesaj göndermez. `compact`: listede yalnız simge (dokunma alanı 40 px).
 */
export function ContactActions({
  name,
  phone,
  email,
  compact,
  className,
  mailOnWide,
}: {
  name: string;
  phone: string | null | undefined;
  email: string | null | undefined;
  compact?: boolean;
  className?: string;
  /** Rehber listesi (22.12): telefonda e-posta düğmesi yer açmak için gizlenir; basılı tutma menüsünde durur. */
  mailOnWide?: boolean;
}) {
  const t = useTranslations('contacts');
  const wa = phone ? whatsappLink(phone) : null;
  if (!phone && !email) return null;
  const cls = (tone?: 'wa') =>
    buttonClass({
      variant: 'secondary',
      className: cn(compact && 'size-10 px-0!', tone === 'wa' && 'text-success'),
    });
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {phone && (
        <a href={`tel:${phone.replace(/\s/g, '')}`} className={cls()} aria-label={t('callLabel', { name })} title={compact ? t('call') : undefined}>
          <Phone className={compact ? 'size-5 shrink-0' : 'size-4 shrink-0'} aria-hidden />
          {!compact && t('call')}
        </a>
      )}
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer" className={cls('wa')} aria-label={t('whatsappLabel', { name })} title={compact ? t('whatsapp') : undefined}>
          <MessageCircle className={compact ? 'size-5 shrink-0' : 'size-4 shrink-0'} aria-hidden />
          {!compact && t('whatsapp')}
        </a>
      )}
      {email && (
        <a href={`mailto:${email}`} className={cn(cls(), mailOnWide && 'max-sm:hidden')} aria-label={t('mailLabel', { name })} title={compact ? t('mail') : undefined}>
          <Mail className={compact ? 'size-5 shrink-0' : 'size-4 shrink-0'} aria-hidden />
          {!compact && t('mail')}
        </a>
      )}
    </div>
  );
}

'use client';
import type { MessageChannel } from '@artlift/shared';
import { BellRing, Mail, MessageCircle, MessageSquareText, Moon, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { STATUS_TONE, type MessageRow } from '@/lib/messages';

const CHANNEL_ICON: Record<MessageChannel, typeof Mail> = { SMS: MessageSquareText, EMAIL: Mail, PUSH: BellRing, WHATSAPP: MessageCircle, APP: Smartphone };

export function ChannelIcon({ channel, className }: { channel: MessageChannel; className?: string }) {
  const Icon = CHANNEL_ICON[channel];
  return <Icon className={cn('size-4', className)} aria-hidden />;
}

/** Kanal adı + ikonu (liste satırında kısa etiket). */
export function ChannelBadge({ channel }: { channel: MessageChannel }) {
  const t = useTranslations('messages.channel');
  return (
    <Badge>
      <ChannelIcon channel={channel} className="size-3.5" />
      {t(channel)}
    </Badge>
  );
}

/**
 * Durum rozeti: Sırada (sessiz saatte bekliyorsa "Sessiz saat"), Gönderildi, Ulaştı, Hata, Atlandı...
 * Bekleme ve atlanma sebebi ayrıntıda yazılır.
 */
export function MessageStatusBadge({ m }: { m: Pick<MessageRow, 'status' | 'holdReason'> }) {
  const t = useTranslations('messages');
  if (m.status === 'QUEUED' && m.holdReason === 'QUIET_HOURS')
    return (
      <Badge tone="warning">
        <Moon className="size-3.5" aria-hidden />
        {t('quietBadge')}
      </Badge>
    );
  return <Badge tone={STATUS_TONE[m.status]}>{t(`status.${m.status}`)}</Badge>;
}

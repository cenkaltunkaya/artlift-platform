'use client';
import type { MessageChannel } from '@artlift/shared';
import { BellRing, Mail, MessageCircle, MessageSquareText, Moon, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { type MessageRow } from '@/lib/messages';
import { MESSAGE_STATUS_TONE } from '@/lib/status-tones';

const CHANNEL_ICON: Record<MessageChannel, typeof Mail> = { SMS: MessageSquareText, EMAIL: Mail, PUSH: BellRing, WHATSAPP: MessageCircle, APP: Smartphone };

export function ChannelIcon({ channel, className }: { channel: MessageChannel; className?: string }) {
  const Icon = CHANNEL_ICON[channel];
  return <Icon className={cn('size-4', className)} aria-hidden />;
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
  return <Badge tone={MESSAGE_STATUS_TONE[m.status]}>{t(`status.${m.status}`)}</Badge>;
}

'use client';
import type { AnnouncementLevel } from '@artlift/shared';
import { Megaphone, OctagonAlert, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/misc';
import { LEVEL_CARD, LEVEL_TEXT, LEVEL_TONE } from '@/lib/announcements';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';

const ICON: Record<AnnouncementLevel, typeof Megaphone> = { CRITICAL: OctagonAlert, URGENT: TriangleAlert, IMPORTANT: Megaphone };

export function LevelBadge({ level }: { level: AnnouncementLevel }) {
  const t = useTranslations('announcements.level');
  return <Badge tone={LEVEL_TONE[level]}>{t(level)}</Badge>;
}

/**
 * Seviyeye göre renkli duyuru kartı (portal web, panel önizlemesi). Kritik kırmızı, acil turuncu, önemli mavi; okunmamış
 * duyuruda "Yeni" işareti.
 */
export function AnnouncementCard({ level, title, body, createdAt, unread, onOpen, highlight, footer }: { level: AnnouncementLevel; title: string; body: string; createdAt?: string | null; unread?: boolean; onOpen?: () => void; highlight?: boolean; footer?: ReactNode }) {
  const t = useTranslations('announcements');
  const d = useDate();
  const Icon = ICON[level];
  const inner = (
    <>
      <div className="flex items-start gap-3">
        <Icon aria-hidden className={cn('mt-0.5 size-5 shrink-0', LEVEL_TEXT[level])} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <LevelBadge level={level} />
            {unread && <Badge tone="danger">{t('new_badge')}</Badge>}
            {createdAt && <span className="text-[0.8125rem] text-muted">{d.dateTime(createdAt)}</span>}
          </div>
          <p className={cn('mt-1.5 text-base leading-snug', unread ? 'font-semibold' : 'font-medium')}>{title}</p>
          <p className="mt-1 whitespace-pre-line text-sm text-ink/80">{body}</p>
          {footer}
        </div>
      </div>
    </>
  );
  const cls = cn('block w-full rounded-xl border p-4 text-start', LEVEL_CARD[level], highlight && 'ring-2 ring-brand');
  if (!onOpen) return <div className={cls} data-testid="announcement-card" data-level={level}>{inner}</div>;
  return (
    <button type="button" onClick={onOpen} className={cn(cls, 'cursor-pointer transition-opacity hover:opacity-90')} data-testid="announcement-card" data-level={level}>
      {inner}
    </button>
  );
}

'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Popover } from 'radix-ui';
import { useState } from 'react';
import { api, post } from '@/lib/api';
import { groupNotifications, NotificationItems, type Notification } from './notification-list';

export function NotificationBell() {
  const t = useTranslations('notifications');
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 30_000,
  });
  const readAll = useMutation({
    mutationFn: () => post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.unread ?? 0;
  // Ar-Ge tur 7: aynı işin art arda gelen tekrarları tek satırda "×3".
  const items = groupNotifications(data?.items ?? []);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="relative inline-flex size-11 lg:size-9 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
        aria-label={unread ? t('triggerUnread', { count: unread }) : t('trigger')}
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span aria-hidden className="absolute end-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-4 font-semibold text-white ring-2 ring-surface">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold">
              {t('title')}
              {unread > 0 && <span className="rounded-full bg-brand-soft px-1.5 text-xs font-semibold text-brand">{t('unreadCount', { count: unread })}</span>}
            </p>
            {unread > 0 && (
              <button className="text-xs font-medium text-brand hover:underline" onClick={() => readAll.mutate()}>
                {t('markAllRead')}
              </button>
            )}
          </div>
          {items.length ? (
            <NotificationItems items={items} onNavigate={() => setOpen(false)} className="max-h-96 overflow-y-auto" />
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-canvas text-muted">
                <BellOff className="size-5" />
              </span>
              <p className="text-sm font-medium">{t('empty')}</p>
              <p className="text-xs text-muted">{t('emptyHint')}</p>
            </div>
          )}
          <div className="border-t border-line px-4 py-2.5 text-center">
            <Link href="/notifications" onClick={() => setOpen(false)} className="tap-44 text-sm font-medium text-brand hover:underline">
              {t('seeAll')}
            </Link>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

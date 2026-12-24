'use client';
import { CONVERSATION_FILTERS, type ConversationFilter } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { StaffConversation } from '@/lib/conversations';
import { useDate } from '@/lib/format';
import { ConversationRow } from './conversation-row';

const KEY = 'artlift.conversations.filter';
/** Liste sayfasında seçilen süzgeç bu sekme için hatırlanır. */
export function rememberConversationFilter(f: ConversationFilter) {
  try {
    sessionStorage.setItem(KEY, f);
  } catch {
    /* gizli sekme: hatırlanmaz */
  }
}

/**
 * Geniş ekranda (yatay tablet ve bilgisayar) mesaj ayrıntısının solunda duran dar liste (denetim 24.12.2026,
 * ekran-tablet-09): sıradaki mesaja geçmek için listeye geri dönmek gerekmez. Liste sayfasında son seçilen süzgeçle
 * gelir; açık olan kayıt vurgulanır.
 */
export function ConversationSideList({ activeId }: { activeId: string }) {
  const t = useTranslations('conversations');
  const d = useDate();
  const [filter, setFilter] = useState<ConversationFilter>('open');
  useEffect(() => {
    try {
      const f = sessionStorage.getItem(KEY);
      if (f && (CONVERSATION_FILTERS as readonly string[]).includes(f)) setFilter(f as ConversationFilter);
    } catch {
      /* varsayılan süzgeç */
    }
  }, []);
  const list = useQuery({
    queryKey: ['conversations', 'list', 'side', filter],
    queryFn: () => api<{ items: StaffConversation[]; nextCursor: string | null }>(`/conversations?${new URLSearchParams({ filter, limit: '30' })}`),
  });
  const rows = list.data?.items ?? [];
  return (
    <Card data-testid="conversation-side-list">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="min-w-0 truncate text-[15px] font-semibold">{t(`filter.${filter}`)}</h2>
        <Link href="/customer-messages" className="tap-inline shrink-0 text-sm font-medium text-brand hover:underline">
          {t('title')}
        </Link>
      </div>
      {list.isLoading ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : !rows.length ? (
        <p className="px-4 py-5 text-sm text-muted">{t(`empty.${filter}`)}</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((c) => (
            <ConversationRow key={c.id} c={c} when={d.relative(c.lastMessageAt)} active={c.id === activeId} />
          ))}
        </ul>
      )}
    </Card>
  );
}

'use client';
import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ConversationSideList } from '@/components/conversations/side-list';
import { useWideScreen } from '@/components/ui/accordion';

/**
 * Müşteri mesajlarında ana-detay düzeni (denetim 24.12.2026, ekran-tablet-09): geniş ekranda (1024 px ve üstü) bir
 * mesaj açıkken solda dar liste, sağda yazışma durur; sıradaki mesaja tek dokunuşla geçilir. Liste sayfası ve
 * telefon / dikey tablet düzeni değişmez.
 */
export default function CustomerMessagesLayout({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id?: string }>();
  const wide = useWideScreen();
  const split = !!id && wide;
  // Ağaç yapısı iki durumda da aynı: ekran genişleyince / dönünce sayfa (yazılan yanıt) yeniden kurulmaz.
  return (
    <div className={split ? 'grid grid-cols-[minmax(0,21rem)_minmax(0,1fr)] items-start gap-5' : undefined}>
      {split && (
        <aside className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-xl">
          <ConversationSideList activeId={id} />
        </aside>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

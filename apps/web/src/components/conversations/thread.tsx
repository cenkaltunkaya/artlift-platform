'use client';
import { Lock, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox, Textarea } from '@/components/ui/field';
import { Badge } from '@/components/ui/misc';
import type { ThreadMessage } from '@/lib/conversations';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';

/**
 * 22.12.2026: konuşma baloncukları (panel ve portal ortak). Kendi tarafının mesajları sağda (yön bağımsız: `ms-auto`),
 * karşı tarafınki solda. İç not (yalnız panelde) sarı zeminli ve "Müşteri görmez" etiketlidir.
 */
export function Thread({ messages, ownSide }: { messages: ThreadMessage[]; ownSide: 'CUSTOMER' | 'STAFF' }) {
  const t = useTranslations('conversations');
  const d = useDate();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);
  return (
    <ol className="flex flex-col gap-3 p-4" data-testid="conversation-thread">
      {messages.map((m) => {
        const own = m.side === ownSide;
        return (
          <li key={m.id} className={cn('flex max-w-[85%] flex-col gap-1', own ? 'ms-auto items-end' : 'me-auto items-start')} data-side={m.side} data-internal={m.internal ? 'true' : undefined}>
            <span className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
              {/* Portalda personel yanıtı: yanıtlayanın fotoğrafı (yoksa baş harfler; 23.12.2026). */}
              {!own && m.side === 'STAFF' && m.authorPhotoUrl !== undefined && <Avatar user={{ name: m.author, photoUrl: m.authorPhotoUrl }} size="sm" />}
              <span className="font-medium text-ink">{m.mine ? t('you') : m.author}</span>
              <span>{d.dateTime(m.createdAt)}</span>
              {m.internal && (
                <Badge tone="warning">
                  <Lock className="size-3" aria-hidden />
                  {t('internalBadge')}
                </Badge>
              )}
            </span>
            <p
              className={cn(
                'rounded-2xl px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words',
                m.internal ? 'border border-dashed border-warning/60 bg-warning-soft text-ink' : own ? 'bg-brand text-on-brand' : 'border border-line bg-surface text-ink',
              )}
            >
              {m.body}
            </p>
          </li>
        );
      })}
      <div ref={end} />
    </ol>
  );
}

/** Yanıt kutusu. `allowInternal`: personel "İç not" seçebilir (müşteriye gitmez, bildirim üretmez). */
export function ReplyBox({ onSend, allowInternal, disabledText }: { onSend: (body: string, internal: boolean) => Promise<unknown>; allowInternal?: boolean; disabledText?: string }) {
  const t = useTranslations('conversations');
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    try {
      await onSend(text, internal);
      setBody('');
      setInternal(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cn('flex flex-col gap-2 border-t border-line p-4', internal && 'bg-warning-soft/60')}>
      {disabledText && <p className="text-[13px] text-muted">{disabledText}</p>}
      <Textarea
        aria-label={internal ? t('notePlaceholder') : t('replyPlaceholder')}
        placeholder={internal ? t('notePlaceholder') : t('replyPlaceholder')}
        rows={3}
        maxLength={2000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
        }}
        data-testid="conversation-reply"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {allowInternal ? <Checkbox label={t('internalToggle')} checked={internal} onChange={(e) => setInternal(e.target.checked)} data-testid="conversation-internal" /> : <span />}
        <Button onClick={() => void send()} loading={busy} disabled={!body.trim()} data-testid="conversation-send">
          {internal ? <Lock className="size-4" aria-hidden /> : <Send className="size-4 rtl:rotate-180" aria-hidden />}
          {internal ? t('saveNote') : t('send')}
        </Button>
      </div>
    </div>
  );
}

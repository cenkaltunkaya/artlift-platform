'use client';
import type { QuoteStatus } from '@artlift/shared';
import { Ban, Check, ChevronDown, Send, SendHorizontal, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/misc';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { QUOTE_STATUS_TONE } from '@/lib/status-tones';
import { useCan } from '@/lib/session';

/** Satırdaki seçiciden seçilebilen işlemler (geçersiz geçiş listede hiç yoktur; asıl kural sunucuda). */
export type TrackingAction = 'markSent' | 'send' | 'approve' | 'reject' | 'cancel';

type Can = (p: 'quote.send' | 'quote.record_decision' | 'quote.create') => boolean;

/**
 * Durumdan ve izinden geçerli geçişler (docs/01 "Teklif takip"):
 * Beklemede → Gönderildi (elle) / Müşteriye gönder / İptal; Gönderildi (veya süresi doldu) → Onaylandı / Reddedildi / İptal.
 * Reddedilen, iptal edilen, onaylanan ve işe dönüşen teklifte seçenek yoktur.
 */
export function trackingActions(status: QuoteStatus, can: Can): TrackingAction[] {
  const out: TrackingAction[] = [];
  if (status === 'DRAFT') {
    if (can('quote.send')) out.push('markSent', 'send');
    if (can('quote.create')) out.push('cancel');
  }
  if (status === 'SENT' || status === 'EXPIRED') {
    if (can('quote.record_decision')) out.push('approve', 'reject');
    if (can('quote.create')) out.push('cancel');
  }
  return out;
}

/** Teklif takipteki durum adı (Cenk'in sözcükleri: taslak = "Beklemede"). */
export function TrackingStatusBadge({ status, className }: { status: QuoteStatus; className?: string }) {
  const t = useTranslations('quotes.tracking.state');
  return (
    <Badge tone={QUOTE_STATUS_TONE[status]} className={className}>
      {t(status)}
    </Badge>
  );
}

const ICONS: Record<TrackingAction, ReactNode> = {
  markSent: <Send />,
  send: <SendHorizontal />,
  approve: <Check />,
  reject: <X />,
  cancel: <Ban />,
};

/**
 * Satırın sağındaki durum seçici: mevcut durum rozeti + açılan liste. Seçilen işlem önce onay penceresi açar
 * (`onPick`); burada hiçbir şey kaydedilmez. Telefonda `wide` ile kart genişliğinde, büyük dokunma alanı.
 */
export function TrackingStatusPicker({ status, number, onPick, wide }: { status: QuoteStatus; number: string; onPick: (a: TrackingAction) => void; wide?: boolean }) {
  const t = useTranslations('quotes.tracking');
  const can = useCan();
  const actions = trackingActions(status, can);
  if (!actions.length) return <TrackingStatusBadge status={status} />;
  return (
    <Menu>
      <MenuTrigger
        aria-label={t('picker', { number, status: t(`state.${status}`) })}
        className={cn(
          'relative z-10 inline-flex items-center justify-between gap-2 rounded-lg border border-line bg-surface ps-1.5 pe-2 text-sm hover:bg-canvas focus-visible:ring-3 focus-visible:ring-brand/25 focus-visible:outline-none',
          wide ? 'h-11 w-full' : 'h-9',
        )}
      >
        <TrackingStatusBadge status={status} />
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </MenuTrigger>
      <MenuContent className="min-w-60">
        {actions.map((a, i) => (
          <span key={a}>
            {a === 'cancel' && i > 0 && <MenuSeparator />}
            <MenuItem icon={ICONS[a]} danger={a === 'reject' || a === 'cancel'} onSelect={() => onPick(a)}>
              <span className="flex flex-col">
                <span>{t(`action.${a}`)}</span>
                {(a === 'markSent' || a === 'send') && <span className="text-xs text-muted">{t(`actionHint.${a}`)}</span>}
              </span>
            </MenuItem>
          </span>
        ))}
      </MenuContent>
    </Menu>
  );
}

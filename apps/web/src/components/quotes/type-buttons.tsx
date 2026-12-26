'use client';
import { QUOTE_TYPES, type QuoteType } from '@artlift/shared';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

/**
 * Teklif türü (Cenk 26.12.2026: "tık tık dokunacağım, alta listelenecek"): beş tür tek satırda, kaydırmasız. Dokununca
 * süzer, seçiliye yeniden dokununca kalkar. Teklifler'de telefonda aynı seçim üst bandın ikinci satırındadır (PageHeader `tabs`).
 */
export function TypeButtons({ value, onChange }: { value: QuoteType | ''; onChange: (v: QuoteType | '') => void }) {
  const t = useTranslations('quotes.list');
  const tt = useTranslations('quotes.type');
  return (
    <div role="group" aria-label={t('type')} data-testid="quote-types" className="flex gap-1.5">
      {QUOTE_TYPES.map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          aria-label={tt(k)}
          onClick={() => onChange(value === k ? '' : k)}
          className={cn(
            'relative h-10 min-w-0 flex-auto rounded-lg border px-1 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
            value === k ? 'border-brand bg-brand font-semibold text-on-brand' : 'border-line bg-surface font-medium text-ink hover:bg-canvas',
          )}
        >
          {t(`typeShort.${k}`)}
          {value === k && <X className="absolute end-0.5 top-0.5 size-3" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

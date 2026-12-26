'use client';
import { QUOTE_TYPES, type QuoteStatus, type QuoteType } from '@artlift/shared';
import { Ellipsis, Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/field';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { cn } from '@/lib/cn';

const STATUSES = ['DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const satisfies readonly QuoteStatus[];
/** Seyrek bakılanlar en sağdaki kare düğmenin menüsünde. */
const RARE = ['CANCELLED', 'SUPERSEDED'] as const satisfies readonly QuoteStatus[];

/** Eşit boyda, çerçeveli, tek satırlık süzgeç düğmesi (Teklif takip). */
function FilterCell({ label, on, onClick, count }: { label: string; on: boolean; onClick: () => void; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'relative flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border px-1 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        on ? 'border-brand bg-brand font-semibold text-on-brand' : 'border-line bg-surface font-medium text-ink hover:bg-canvas',
      )}
    >
      {label}
      {/* Dar tablette (dik) yalnız yazı sığar. */}
      {count !== undefined && <span className={cn('tabular-nums max-lg:hidden', on ? 'opacity-80' : 'text-muted')}>{count}</span>}
      {on && <X className="absolute end-1 top-1 size-3" aria-hidden />}
    </button>
  );
}

/** "Kırmızı etiket": teklif süzgeci değil, kırmızı etiketli asansörlerin listesi. Telefonda (`compact`) arama kutusunun yanında kısa adıyla. */
export function RedLabelButton({ on, count, onClick, compact }: { on: boolean; count?: number; onClick: () => void; compact?: boolean }) {
  const t = useTranslations('quotes.tracking');
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={count === undefined ? t('red') : `${t('red')} ${count}`}
      onClick={onClick}
      className={cn(
        'relative flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border px-2 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        compact ? 'shrink-0' : 'col-span-2 w-full',
        on ? 'border-brand bg-brand font-semibold text-on-brand' : 'border-line bg-surface font-medium text-ink hover:bg-canvas',
      )}
    >
      <span className="size-2.5 shrink-0 rounded-full bg-danger ring-1 ring-surface" aria-hidden />
      {compact ? t('redShort') : t('red')}
      {count !== undefined && <span className={cn('tabular-nums', on ? 'opacity-80' : 'text-muted')}>{count}</span>}
      {on && <X className="absolute end-1 top-1 size-3" aria-hidden />}
    </button>
  );
}

/**
 * Tablet ve bilgisayarda Teklif takip süzgeci (Cenk 26.12.2026: "hepsi aynı boyutta, tek satır, soldan sağa yaslansın"): altı
 * eşit sütun ve bir kare. Üst sırada tipler ve Kırmızı etiket, alt sırada durumlar ve kare menü; altlarında arama. Dokununca süzer, seçiliye yeniden
 * dokununca kalkar; sayılar seçili tipe uyar.
 */
export function QuoteFilterGrid({
  type,
  onType,
  status,
  onStatus,
  counts,
  red,
  hint,
  search,
  onSearch,
  extra,
}: {
  type: QuoteType | '';
  onType: (v: QuoteType | '') => void;
  status: QuoteStatus | '';
  onStatus: (v: QuoteStatus | '') => void;
  counts?: Partial<Record<QuoteStatus, number>>;
  red: { on: boolean; count?: number; onClick: () => void };
  hint: string;
  search: string;
  onSearch: (v: string) => void;
  /** Düğmesi olmayan süzgeç (başka sayfadan gelen görünüm): adı ve kaldırma. */
  extra?: { label: string; onRemove: () => void };
}) {
  const t = useTranslations('quotes.list');
  const tt = useTranslations('quotes.type');
  const ts = useTranslations('quotes.status');
  const tf = useTranslations('common.mobileFilters');
  const rare = RARE.find((s) => s === status);
  const cell = (key: string, label: string, on: boolean, onClick: () => void, count?: number) => <FilterCell key={key} label={label} on={on} onClick={onClick} count={count} />;
  return (
    <div data-testid="quote-filter-grid" className="flex flex-col gap-2 border-b border-line p-3">
      <div className="grid grid-cols-[repeat(6,minmax(0,1fr))_2.75rem] gap-2">
        <div role="group" aria-label={t('type')} className="contents">
          {QUOTE_TYPES.map((k) => cell(k, tt(k), type === k, () => onType(type === k ? '' : k)))}
        </div>
        <RedLabelButton {...red} />
        <div role="group" aria-label={t('col.status')} className="contents">
          {STATUSES.map((k) => cell(k, ts(k), status === k, () => onStatus(status === k ? '' : k), counts?.[k] ?? (counts ? 0 : undefined)))}
          <Menu>
            <MenuTrigger
              aria-label={t('moreStatuses')}
              title={t('moreStatuses')}
              className={cn(
                'flex h-11 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                rare ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-ink hover:bg-canvas',
              )}
            >
              <Ellipsis className="size-5" aria-hidden />
            </MenuTrigger>
            <MenuContent>
              {RARE.map((k) => (
                <MenuItem key={k} checked={status === k} onSelect={() => onStatus(status === k ? '' : k)}>
                  {ts(k)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {[rare && { label: ts(rare), onRemove: () => onStatus('') }, extra].map(
          (c) =>
            c && (
              <button key={c.label} type="button" aria-label={tf('remove', { label: c.label })} onClick={c.onRemove} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-brand-soft px-3 text-sm font-medium text-brand-strong">
                {c.label}
                <X className="size-3.5" aria-hidden />
              </button>
            ),
        )}
        <p className="min-w-0 flex-1 text-note text-muted">{hint}</p>
        <div className="relative w-72 shrink-0">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={search} onChange={(e) => onSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-11 ps-9" />
        </div>
      </div>
    </div>
  );
}

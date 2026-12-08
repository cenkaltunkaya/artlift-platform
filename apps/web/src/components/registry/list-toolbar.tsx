'use client';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';

export const ARCHIVE_FILTERS = ['false', 'true', 'all'] as const;
export type ArchiveFilter = (typeof ARCHIVE_FILTERS)[number];

/** Liste üstü: aktif/arşiv sekmeleri, ek süzgeçler ve arama kutusu. */
export function ListToolbar({
  archived,
  onArchived,
  q,
  onQ,
  placeholder,
  children,
}: {
  archived: ArchiveFilter;
  onArchived: (v: ArchiveFilter) => void;
  q: string;
  onQ: (v: string) => void;
  placeholder: string;
  children?: ReactNode;
}) {
  const t = useTranslations('common');
  return (
    <div className="flex flex-col gap-3 border-b border-line p-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex gap-1 rounded-lg bg-canvas p-1">
          {ARCHIVE_FILTERS.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={archived === s}
              onClick={() => onArchived(s)}
              className={cn('h-8 shrink-0 rounded-md px-3 text-sm font-medium', archived === s ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
            >
              {t(`filterArchive.${s}`)}
            </button>
          ))}
        </div>
        {children}
      </div>
      <div className="relative lg:w-80">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input value={q} onChange={(e) => onQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="ps-9" type="search" />
      </div>
    </div>
  );
}

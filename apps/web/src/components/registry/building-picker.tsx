'use client';
import { useQuery } from '@tanstack/react-query';
import { Building2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useId, useState } from 'react';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { Page } from '@/lib/types';

type BuildingRef = { id: string; name: string; customer?: { name: string } | null };

/**
 * Aramalı bina seçici (denetim 24.12.2026, web-kod-15): düz açılır liste en çok 200 bina gösteriyordu ve aranamıyordu.
 * Yazdıkça sunucuda arar (sınır yok); ok tuşlarıyla gezilir, Enter seçer, Esc kapatır.
 */
export function BuildingPicker({ id, value, onChange }: { id: string; value: string; onChange: (buildingId: string) => void }) {
  const tc = useTranslations('common');
  const listId = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = useDeferredValue(text.trim());
  const picked = useQuery({ queryKey: ['building', value, 'name'], queryFn: () => api<BuildingRef>(`/buildings/${value}`), enabled: !!value, staleTime: 60_000 });
  const results = useQuery({
    queryKey: ['buildings', 'pick', query],
    queryFn: () => api<Page<BuildingRef>>(`/buildings?limit=8${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: open && !value,
    staleTime: 15_000,
  });
  if (value) {
    return (
      <div className="flex min-h-10 items-center gap-2 rounded-lg border border-line bg-canvas/50 py-1.5 ps-3 pe-1.5" data-testid="building-picked">
        <Building2 className="size-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{picked.data?.name ?? '…'}</span>
        <button id={id} type="button" onClick={() => onChange('')} aria-label={tc('pickerChange')} className="grid size-8 place-items-center rounded-md text-muted hover:bg-canvas hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }
  const items = results.data?.items ?? [];
  const show = open && (items.length > 0 || (results.isSuccess && query.length > 0));
  const pick = (b: BuildingRef) => {
    onChange(b.id);
    setText('');
    setOpen(false);
  };
  return (
    <div className="relative">
      <Input
        id={id}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && show && items[active]) {
            e.preventDefault();
            pick(items[active]);
          }
        }}
        placeholder={tc('buildingSearch')}
        autoComplete="off"
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && items[active] ? `${listId}-${active}` : undefined}
        data-testid="building-search"
      />
      {show && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
          {items.length === 0 && <li className="px-3 py-3 text-sm text-muted">{tc('pickerNoResult')}</li>}
          {items.map((b, i) => (
            <li key={b.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                className={cn('flex min-h-11 w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-canvas', i === active && 'bg-canvas')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(b)}
              >
                <Building2 className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{b.name}</span>
                  {b.customer?.name && <span className="block truncate text-xs text-muted">{b.customer.name}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

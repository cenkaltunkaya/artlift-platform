'use client';
import { useQuery } from '@tanstack/react-query';
import { BookUser, Plus, UserRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import type { Contact, ContactList, ContactRef } from '@/lib/contacts';
import { cn } from '@/lib/cn';
import { displayPhone } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Kişi rehberi (20.12.2026): cari yetkilisi / bina yöneticisi seçici. Yazınca rehberde arar; listeden seçilir ya da
 * yazılan ad kaydedilince sunucuda yeni kişi olarak açılır. Seçili kişi kart olarak görünür ("Değiştir" ile yeniden yazılır).
 * Rehber yetkisi olmayan kullanıcı düz ad kutusu görür (kişi yine sunucuda rehbere girer).
 */
export function ContactPicker({
  id,
  name,
  linked,
  onType,
  onPick,
  onClear,
  invalid,
  describedBy,
  disabled,
}: {
  id: string;
  /** Yazılı ad (formdaki contactName / managerName) */
  name: string;
  /** Rehberden seçili kişi (yoksa null) */
  linked: ContactRef | null;
  onType: (name: string) => void;
  onPick: (c: Contact) => void;
  onClear: () => void;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
}) {
  const t = useTranslations('contacts.picker');
  const can = useCan();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const canSearch = can('contact.read');
  const query = useDeferredValue(name.trim());
  const results = useQuery({
    queryKey: ['contacts', 'pick', query],
    queryFn: () => api<ContactList>(`/contacts?limit=8${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: canSearch && open && !linked && !disabled,
    staleTime: 15_000,
  });

  if (linked) {
    return (
      <div className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg border border-line bg-canvas/50 py-1.5 ps-3 pe-1.5 sm:gap-3" data-testid="contact-picked" data-summary={linked.name}>
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-strong">
          <UserRound className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{linked.name}</span>
          <span className="block truncate text-xs text-muted">{[linked.phone && displayPhone(linked.phone), linked.email].filter(Boolean).join(' · ') || t('linked')}</span>
        </span>
        {canSearch && (
          <Link href={`/contacts/${linked.id}`} className="hidden text-xs font-medium text-brand hover:underline sm:inline">
            {t('openCard')}
          </Link>
        )}
        {!disabled && (
          <Button variant="ghost" size="sm" onClick={onClear} className="shrink-0 px-2 sm:px-3">
            <X className="size-4" aria-hidden />
            {t('change')}
          </Button>
        )}
      </div>
    );
  }

  const items = results.data?.items ?? [];
  const typed = name.trim();
  return (
    <div className="relative">
      <BookUser className="pointer-events-none absolute start-3 top-5 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input
        id={id}
        value={name}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        role={canSearch ? 'combobox' : undefined}
        aria-expanded={canSearch ? open : undefined}
        aria-controls={canSearch ? listId : undefined}
        aria-autocomplete={canSearch ? 'list' : undefined}
        placeholder={t('placeholder')}
        autoComplete="off"
        className="ps-9"
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
        }}
      />
      {typed && !open && <p className="mt-1 text-[0.8125rem] text-muted">{t('newHint')}</p>}
      {canSearch && open && (results.data || typed) && (
        <div id={listId} role="listbox" className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-line bg-surface shadow-lg">
          {items.length > 0 && <p className="px-3 pt-2 text-xs font-semibold tracking-wide text-muted uppercase">{t('fromDirectory')}</p>}
          <ul className="max-h-64 overflow-y-auto">
            {items.map((c) => (
              <li key={c.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  // Kutudan çıkmadan (blur) önce seçilsin
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onPick(c);
                    setOpen(false);
                  }}
                  className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-start hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {[c.phone && displayPhone(c.phone), c.links[0] ? c.links[0].name : c.organization].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {typed && !items.some((c) => c.name.toLocaleLowerCase('tr') === typed.toLocaleLowerCase('tr')) && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOpen(false)}
              className={cn('flex min-h-11 w-full items-center gap-2 px-3 py-2 text-start text-sm font-medium text-brand hover:bg-canvas', items.length > 0 && 'border-t border-line')}
            >
              <Plus className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{t('addNew', { name: typed })}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

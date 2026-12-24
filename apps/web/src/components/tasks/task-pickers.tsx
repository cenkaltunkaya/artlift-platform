'use client';
import { supplierNameKey } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Handshake, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useId, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/field';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Customer, Page } from '@/lib/types';
import type { PartnerRef } from '@/lib/tasks';

/** Seçili kayıt kartı (ad + Değiştir). */
function Picked({ icon, name, onClear, clearLabel, testId }: { icon: ReactNode; name: string; onClear?: () => void; clearLabel: string; testId: string }) {
  return (
    <div className="flex min-h-10 items-center gap-2 rounded-lg border border-line bg-canvas/50 py-1.5 ps-3 pe-1.5" data-testid={testId} data-summary={name}>
      <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-strong [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
      {onClear && (
        <button type="button" onClick={onClear} aria-label={clearLabel} className="grid size-8 place-items-center rounded-md text-muted hover:bg-canvas hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

const optionCls = 'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none';

/**
 * "Nerede / kimin için" (24.12.2026, Cenk): 3 harf yazınca cariler önerilir; seçilirse görev cari kartında da görünür.
 * Cari değilse yazılan yazı olduğu gibi kalır ("Efe Plaza"). Bağlı kayıtlı görevde ve alt görevde salt okunur.
 */
export function PlacePicker({
  id,
  customer,
  text,
  locked,
  onCustomer,
  onText,
  describedBy,
}: {
  id: string;
  customer: { id: string; name: string } | null;
  text: string;
  locked?: boolean;
  onCustomer: (c: { id: string; name: string } | null) => void;
  onText: (v: string) => void;
  describedBy?: string;
}) {
  const t = useTranslations('tasks.place');
  const can = useCan();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const query = useDeferredValue(text.trim());
  const canSearch = can('customer.read');
  const results = useQuery({
    queryKey: ['customers', 'pick', query],
    queryFn: () => api<Page<Customer>>(`/customers?customerStatus=all&limit=8&q=${encodeURIComponent(query)}`),
    enabled: canSearch && open && !customer && query.length >= 3,
    staleTime: 15_000,
  });
  if (customer) return <Picked icon={<Building2 />} name={customer.name} onClear={locked ? undefined : () => onCustomer(null)} clearLabel={t('clear')} testId="place-picked" />;
  const items = results.data?.items ?? [];
  const show = open && query.length >= 3 && items.length > 0;
  return (
    <div className="relative">
      <Input
        id={id}
        aria-describedby={describedBy}
        value={text}
        onChange={(e) => {
          onText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder={t('placeholder')}
        autoComplete="off"
        maxLength={200}
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        data-testid="place-input"
      />
      {show && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
          {items.map((c) => (
            <li key={c.id} role="option" aria-selected={false}>
              <button
                type="button"
                className={optionCls}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onCustomer({ id: c.id, name: c.name });
                  onText('');
                  setOpen(false);
                }}
              >
                <Building2 className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.name}</span>
                  {(c.code || c.contactName) && <span className="block truncate text-xs text-muted">{[c.code, c.contactName].filter(Boolean).join(' · ')}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Çözüm ortağı (24.12.2026): firma adıyla arar; bulunamazsa "… ekle" yalnız adla kart açar (ayrıntılar sonra rehberden).
 */
export function PartnerPicker({ id, partner, onChange, describedBy }: { id: string; partner: PartnerRef | null; onChange: (p: PartnerRef | null) => void; describedBy?: string }) {
  const t = useTranslations('tasks.partner');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const listId = useId();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const query = useDeferredValue(q.trim());
  const results = useQuery({
    queryKey: ['partners', 'pick', query],
    queryFn: () => api<{ items: PartnerRef[] }>(`/partners${query ? `?q=${encodeURIComponent(query)}` : ''}`),
    enabled: open && !partner,
    staleTime: 15_000,
  });
  if (partner) return <Picked icon={<Handshake />} name={partner.name} onClear={() => onChange(null)} clearLabel={t('clear')} testId="partner-picked" />;
  const items = results.data?.items ?? [];
  const exact = items.some((p) => supplierNameKey(p.name) === supplierNameKey(q));
  const canAdd = can('task.manage') && q.trim().length >= 2 && !exact && !results.isFetching;
  const add = async () => {
    setBusy(true);
    try {
      const p = await post<PartnerRef>('/partners', { name: q.trim() });
      void qc.invalidateQueries({ queryKey: ['partners'] });
      toast.success(t('added', { name: p.name }));
      onChange(p);
      setQ('');
      setOpen(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const show = open && (items.length > 0 || canAdd);
  return (
    <div className="relative">
      <Input
        id={id}
        aria-describedby={describedBy}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder={t('placeholder')}
        autoComplete="off"
        maxLength={200}
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        data-testid="partner-input"
      />
      {show && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
          {items.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button
                type="button"
                className={optionCls}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(p);
                  setQ('');
                  setOpen(false);
                }}
              >
                <Handshake className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              </button>
            </li>
          ))}
          {canAdd && (
            <li role="option" aria-selected={false}>
              <button type="button" className={`${optionCls} font-medium text-brand-strong`} onMouseDown={(e) => e.preventDefault()} onClick={add} disabled={busy} data-testid="partner-add">
                <Plus className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t('add', { name: q.trim() })}</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

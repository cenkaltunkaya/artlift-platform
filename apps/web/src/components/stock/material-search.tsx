'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { ScanButton } from '@/components/stock/scan-dialog';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { useStockFormat, type Material } from '@/lib/stock';
import type { Page } from '@/lib/types';

export type PickedMaterial = Pick<Material, 'id' | 'code' | 'name' | 'unit'>;

/**
 * Malzeme arama ve ekleme (hareket ve sayım satırları). Seçilenler listede soluk görünür.
 * `hint` ile her sonuca ek bilgi (ör. "depoda: 5 adet") yazılabilir.
 */
export function MaterialSearch({
  onPick,
  exclude,
  hint,
  label,
  allowRepeat,
  closeOnPick,
  scan,
  onScanExisting,
}: {
  /** İkinci değer: listedeki tam kart (satış fiyatı, KDV; yetkiliyse alış fiyatı). */
  onPick: (m: PickedMaterial, full: Material) => void;
  exclude: string[];
  hint?: (m: PickedMaterial) => string | null;
  label: string;
  /** Listede tekrar seçilebilsin (teklifte aynı malzeme iki kalemde olabilir). */
  allowRepeat?: boolean;
  /** Seçince sonuç listesi kapansın (çağıran imleci miktar kutusuna götürür; liste formun altına taşmasın). */
  closeOnPick?: boolean;
  /** Arama kutusunun yanında "Okut" düğmesi (QR etiketi / barkod). */
  scan?: boolean;
  /** Okutulan malzeme zaten formdaysa (ör. o satırın miktar kutusuna gitmek için). */
  onScanExisting?: (id: string) => void;
}) {
  const t = useTranslations('stock.picker');
  const f = useStockFormat();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const query = useDeferredValue(q.trim());
  const results = useQuery({
    queryKey: ['materials', 'pick', query],
    queryFn: () => api<Page<Material>>(`/materials?limit=12${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: open,
    staleTime: 15_000,
  });
  const found = results.data?.items ?? [];
  const items = found.filter((m) => allowRepeat || !exclude.includes(m.id));
  // Boş liste: hiç malzeme yok / arama eşleşmedi / bulunanların hepsi zaten forma eklendi.
  const emptyText =
    found.length === 0
      ? query
        ? t('noResults')
        : t('empty')
      : results.data?.nextCursor
        ? t('shownAdded')
        : query
          ? t('allMatchesAdded')
          : t('allAdded');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          type="search"
          value={q}
          aria-label={label}
          placeholder={label}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          className="h-12 ps-9 sm:h-10"
          autoComplete="off"
        />
      </div>
      {scan && (
        <ScanButton
          className="h-12 shrink-0 sm:h-10"
          onFound={(m) => {
            if (!allowRepeat && exclude.includes(m.id)) {
              toast.info(t('alreadyAdded', { name: m.name }));
              onScanExisting?.(m.id);
              return;
            }
            onPick({ id: m.id, code: m.code, name: m.name, unit: m.unit }, m);
            if (closeOnPick) setOpen(false);
          }}
        />
      )}
      </div>
      {open && (
        <div className="rounded-lg border border-line">
          {results.isLoading ? (
            <p className="px-3 py-3 text-sm text-muted">{t('loading')}</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted">{emptyText}</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {items.map((m) => {
                const extra = hint?.(m);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onPick({ id: m.id, code: m.code, name: m.name, unit: m.unit }, m);
                        setQ('');
                        if (closeOnPick) setOpen(false);
                      }}
                      className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{m.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {[m.code, m.brand, extra ?? t('total', { qty: f.qtyUnit(m.totalQuantity, m.unit) })].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <Plus className="size-4 shrink-0 text-brand" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

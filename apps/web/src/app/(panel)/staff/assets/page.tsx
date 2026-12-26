'use client';
import { ASSET_STATUSES, ASSET_TYPES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Package, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { AssetFormDialog } from '@/components/staff/asset';
import { AssetStatusBadge } from '@/components/staff/parts';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { ClearSearch } from '@/components/ui/clear-search';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { todayIso, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Asset, AssetStatus, AssetType } from '@/lib/staff';
import { ExportButton } from '@/components/reports/parts';
import { useSearchInUrl } from '@/lib/url-filters';

/** En yakın kalibrasyon / muayene / sigorta / kasko bitişi (30 gün içinde veya geçmişse uyarı). */
function nextExpiry(a: Asset): string | null {
  return (
    [a.calibrationUntil, a.vehicleInspectionUntil, a.insuranceUntil, a.cascoUntil]
      .filter((x): x is string => !!x)
      .sort()[0] ?? null
  );
}

/** Demirbaşlar: kimde ne var, durum, bitişi yaklaşan tarihler. Değer yalnızca asset.manage'e görünür. */
export default function AssetsPage() {
  const t = useTranslations('hr.asset');
  const ta = useTranslations('staff.assetType');
  const ts = useTranslations('hr.assetStatus');
  const can = useCan();
  const f = useQuoteFormat();
  const router = useRouter();
  const [type, setType] = useState<AssetType | ''>('');
  const [status, setStatus] = useState<AssetStatus | ''>('');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const [add, setAdd] = useState(false);
  const list = useQuery({
    queryKey: ['assets', 'list', type, status, query],
    queryFn: () => {
      const p = new URLSearchParams();
      if (type) p.set('type', type);
      if (status) p.set('status', status);
      if (query) p.set('q', query);
      return api<Asset[]>(`/assets?${p}`);
    },
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider. */
  const exportQuery = () => {
    const p = new URLSearchParams();
    if (type) p.set('type', type);
    if (status) p.set('status', status);
    if (query) p.set('q', query);
    return p;
  };
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const today = todayIso();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<Package />}
        title={t('listTitle')}
        description={t('listHint')}
        actions={
          <>
            <ExportButton reportKey="assets" query={exportQuery} />
            {can('asset.manage') && (
            <Button onClick={() => setAdd(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )}
          </>
        }
      />
      <Card>
        <ListBar className="flex flex-wrap gap-2 border-b border-line p-3">
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('search')}
              aria-label={t('search')}
              className="h-9 ps-9"
            />
          </div>
          <Select
            aria-label={t('field.type')}
            value={type}
            onChange={(e) => setType(e.target.value as AssetType | '')}
            className="h-9 w-auto! text-sm"
          >
            <option value="">{t('allTypes')}</option>
            {ASSET_TYPES.map((k) => (
              <option key={k} value={k}>
                {ta(k)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t('status')}
            value={status}
            onChange={(e) => setStatus(e.target.value as AssetStatus | '')}
            className="h-9 w-auto! text-sm"
          >
            <option value="">{t('allStatuses')}</option>
            {ASSET_STATUSES.map((k) => (
              <option key={k} value={k}>
                {ts(k)}
              </option>
            ))}
          </Select>
        </ListBar>
        {list.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : !list.data?.length ? (
          <EmptyState
            icon={<Package />}
            title={type || status || query ? t('emptySearch') : t('empty')}
            description={type || status || query ? undefined : t('emptyHint')}
            action={
              type || status || query ? (
                <ClearSearch
                  onClear={() => {
                    setType('');
                    setStatus('');
                    setQ('');
                  }}
                />
              ) : (
                can('asset.manage') && (
                  <Button onClick={() => setAdd(true)}>
                    <Plus className="size-4" aria-hidden />
                    {t('add')}
                  </Button>
                )
              )
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((a) => {
              const exp = nextExpiry(a);
              return (
                <li key={a.id}>
                  <Link
                    href={`/staff/assets/${a.id}`}
                    className="flex items-center gap-3 px-4 py-3 hover:bg-canvas"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{a.name}</span>
                      <span className="block truncate text-note text-muted">
                        <span className="font-mono">{a.code}</span> · {ta(a.type)}
                        {a.serial ? ` · ${a.serial}` : ''}
                        {a.plate ? ` · ${a.plate}` : ''}
                        {a.current?.user ? ` · ${fullName(a.current.user)}` : ''}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <AssetStatusBadge status={a.status} />
                      {a.current && !a.current.signed && <Badge tone="warning">{t('unsigned')}</Badge>}
                      {exp && exp <= soon && (
                        <Badge tone={exp < today ? 'danger' : 'warning'}>{t('expiring')}</Badge>
                      )}
                      {a.value !== undefined && a.value !== null && (
                        <span className="text-xs text-muted tabular-nums">{f.money(a.value)}</span>
                      )}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {add && (
        <AssetFormDialog open onOpenChange={setAdd} onDone={(a) => router.push(`/staff/assets/${a.id}`)} />
      )}
    </div>
  );
}

'use client';
import { SavedViews } from '@/components/saved-views';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ClipboardList, History, Package, Percent, Plus, QrCode, ShoppingCart, TriangleAlert, Upload } from 'lucide-react';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useDeferredValue, useState } from 'react';
import { ARCHIVE_FILTERS, ListToolbar, type ArchiveFilter } from '@/components/registry/list-toolbar';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import { FieldListTag, Qty, StockFlags } from '@/components/stock/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, ActionsTh } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/session';
import { useStockFormat, type Material } from '@/lib/stock';
import type { Page } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';
import { ScanButton } from '@/components/stock/scan-dialog';
import { useRouter, useSearchParams } from 'next/navigation';
import { SortTh } from '@/components/ui/sort-th';
import { MATERIAL_SORTS, type MaterialSort } from '@artlift/shared';

export default function MaterialsPage() {
  return (
    <Suspense>
      <MaterialsList />
    </Suspense>
  );
}

function MaterialsList() {
  const t = useTranslations('stock.materials');
  const tc = useTranslations('common');
  const can = useCan();
  const router = useRouter();
  const f = useStockFormat();
  const d = useDate();
  const withCost = can('stock.view_cost');
  // 22.12.2026: süzgeçler adreste tutulur (malzemeye girip geri dönünce kaybolmaz). Kritik stok bildiriminden
  // gelindiyse (?belowCritical=true) kritik görünümü açık gelir.
  const params = useSearchParams();
  const [archived, setArchived] = useState<ArchiveFilter>(() => pickParam(params, 'archived', ARCHIVE_FILTERS) || 'false');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [category, setCategory] = useState(params.get('category') ?? '');
  const [critical, setCritical] = useState(params.get('belowCritical') === 'true');
  const [sort, setSort] = useState<MaterialSort>(() => pickParam(params, 'sort', MATERIAL_SORTS) || 'name');
  const query = useDeferredValue(q.trim());
  const tm = useTranslations('recordMenu');
  // Basılı tutma menüsü (Cenk 22.12): malzeme kartındaki "Stok hareketi" ve "QR etiketi" ile aynı izinler.
  const menu = useRecordMenu<Material>((m) => {
    const live = !m.archivedAt;
    const move = live && can('stock.move');
    return {
      title: m.name,
      subtitle: [m.code, m.brand].filter(Boolean).join(' · '),
      icon: <Package />,
      actions: [
        move && { key: 'in', label: tm('stockIn'), icon: <ArrowDownToLine />, href: `/stock/movements/new?type=IN&material=${m.id}` },
        move && { key: 'out', label: tm('stockOut'), icon: <ArrowUpFromLine />, href: `/stock/movements/new?type=OUT&material=${m.id}` },
        move && { key: 'transfer', label: tm('transfer'), icon: <ArrowLeftRight />, href: `/stock/movements/new?type=TRANSFER&material=${m.id}` },
        { key: 'movements', label: tm('movements'), icon: <History />, href: `/stock/movements?material=${m.id}` },
        live && can('stock.manage') && { key: 'qr', label: t('label'), icon: <QrCode />, href: `/stock/materials/labels?ids=${m.id}` },
      ],
    };
  });
  const urlFilters = new URLSearchParams();
  if (archived !== 'false') urlFilters.set('archived', archived);
  if (category) urlFilters.set('category', category);
  if (critical) urlFilters.set('belowCritical', 'true');
  if (sort !== 'name') urlFilters.set('sort', sort);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);

  const categories = useQuery({ queryKey: ['material-categories'], queryFn: () => api<string[]>('/materials/categories'), staleTime: 60_000 });
  const list = useInfiniteQuery({
    queryKey: ['materials', archived, query, category, critical, sort],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ archived, limit: '50', sort });
      if (query) p.set('q', query);
      if (category) p.set('category', category);
      if (critical) p.set('belowCritical', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<Material>>(`/materials?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ archived, limit: '50', sort });
    if (query) p.set('q', query);
    if (category) p.set('category', category);
    if (critical) p.set('belowCritical', 'true');
    return p;
  };
  /** Etiket sayfası ekrandaki arama ve kategoriyle açılır (kritik/arşiv süzgeci etikete taşınmaz). */
  const labelsQuery = () => {
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (category) p.set('category', category);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  // Kritik altındaki malzeme sayısı (aktif kartlar): listenin üstünde uyarı ve filtre düğmesinde gösterilir.
  const low = useQuery({
    queryKey: ['materials', 'below-critical-count'],
    queryFn: () => api<Page<Material>>('/materials?archived=false&belowCritical=true&limit=100'),
    staleTime: 30_000,
  });
  const lowCount = low.data ? low.data.items.length : 0;
  const lowLabel = low.data?.nextCursor ? '100+' : String(lowCount);
  const filtered = Boolean(query || category || critical);

  return (
    <div>
      {menu.element}
      <PageHeader
        icon={<Package />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {critical && can('stock.manage') && (
              <LinkButton href="/stock/purchase-orders/new?from=critical">
                <ShoppingCart className="size-4" aria-hidden />
                {t('createOrder')}
              </LinkButton>
            )}
            <ExportButton reportKey="materials" query={exportQuery} label={critical ? t('orderList') : undefined} />
            {can('stock.move') && (
              <LinkButton href="/stock/movements/new" variant="secondary">
                <ArrowLeftRight className="size-4" aria-hidden />
                {t('newMovement')}
              </LinkButton>
            )}
            {can('stock.count') && (
              <LinkButton href="/stock/count" variant="secondary">
                <ClipboardList className="size-4" aria-hidden />
                {t('count')}
              </LinkButton>
            )}
            {can('stock.manage') && (
              <LinkButton href={`/stock/materials/labels?${labelsQuery()}`} variant="secondary">
                <QrCode className="size-4" aria-hidden />
                {t('labels')}
              </LinkButton>
            )}
            {can('stock.manage') && (
              <LinkButton href={`/stock/materials/prices${category ? `?category=${encodeURIComponent(category)}` : ''}`} variant="secondary">
                <Percent className="size-4" aria-hidden />
                {t('priceUpdate')}
              </LinkButton>
            )}
            {can('stock.manage') && (
              <LinkButton href="/stock/materials/import" variant="secondary">
                <Upload className="size-4" aria-hidden />
                {t('import')}
              </LinkButton>
            )}
            {can('stock.manage') && (
              <LinkButton href="/stock/materials/new" variant={critical ? 'secondary' : undefined}>
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </LinkButton>
            )}
          </>
        }
      />
      <SavedViews path="/stock/materials" />
      <Card>
        <ListToolbar
          archived={archived}
          onArchived={setArchived}
          q={q}
          onQ={setQ}
          placeholder={t('search')}
          leading={<ScanButton label={t('scan')} onFound={(m) => router.push(`/stock/materials/${m.id}`)} className="h-11 shrink-0" />}
          chips={[
            ...(category ? [{ key: 'cat', label: `${t('category')}: ${category}`, onRemove: () => setCategory('') }] : []),
            ...(critical ? [{ key: 'critical', label: t('belowCriticalFilter'), onRemove: () => setCritical(false) }] : []),
          ]}
          onClear={() => {
            setCategory('');
            setCritical(false);
          }}
        >
          <Select aria-label={t('sortLabel')} value={sort} onChange={(e) => setSort(e.target.value as MaterialSort)} className="h-10 w-auto! min-w-44 md:hidden">
            {(['name', 'code', '-quantity', 'quantity'] as const).map((k) => (
              <option key={k} value={k}>
                {t(`sort.${k.replace('-', 'desc_')}`)}
              </option>
            ))}
          </Select>
          <Select aria-label={t('category')} value={category} onChange={(e) => setCategory(e.target.value)} className="h-10 w-auto! min-w-44">
            <option value="">{t('allCategories')}</option>
            {(categories.data ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <button
            type="button"
            aria-pressed={critical}
            onClick={() => setCritical((v) => !v)}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium',
              critical ? 'border-warning/50 bg-warning-soft text-warning' : 'border-line text-muted hover:text-ink',
            )}
          >
            <TriangleAlert className="size-4" aria-hidden />
            {t('belowCriticalFilter')}
            {lowCount > 0 && <span className="rounded-full bg-warning px-1.5 text-xs font-semibold text-white">{lowLabel}</span>}
          </button>
        </ListToolbar>
        {lowCount > 0 && !critical && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-warning-soft px-4 py-2.5 text-sm text-warning">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span className="font-medium">{t('belowCriticalBanner', { count: lowLabel })}</span>
            <button type="button" onClick={() => setCritical(true)} className="font-semibold underline underline-offset-2 hover:no-underline">
              {t('belowCriticalShow')}
            </button>
          </div>
        )}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Package className="size-8" />}
            title={filtered ? t('emptySearch') : t('empty')}
            description={filtered ? undefined : t('emptyHint')}
            action={
              filtered ? (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setCategory('');
                    setCritical(false);
                  }}
                />
              ) : (
                can('stock.manage') && (
                  <LinkButton href="/stock/materials/new">
                    <Plus className="size-4" aria-hidden />
                    {t('new')}
                  </LinkButton>
                )
              )
            }
          />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <SortTh k="code" sort={sort} onSort={(s) => setSort(s as MaterialSort)}>{t('col.code')}</SortTh>
                  <SortTh k="name" sort={sort} onSort={(s) => setSort(s as MaterialSort)}>{t('col.name')}</SortTh>
                  {critical ? (
                    <>
                      <SortTh k="quantity" sort={sort} onSort={(s) => setSort(s as MaterialSort)} end>{t('col.inDepots')}</SortTh>
                      <th className="px-4 py-2.5 text-end font-medium">{t('col.critical')}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{t('col.shortage')}</th>
                      <th className="px-4 py-2.5 text-start font-medium">{t('col.supplier')}</th>
                      {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.lastPrice')}</th>}
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-2.5 text-start font-medium">{t('col.category')}</th>
                      <SortTh k="quantity" sort={sort} onSort={(s) => setSort(s as MaterialSort)} end firstDesc>{t('col.quantity')}</SortTh>
                      <th className="px-4 py-2.5 text-end font-medium">{t('col.warranty')}</th>
                      {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.value')}</th>}
                    </>
                  )}
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((m) => (
                  <tr key={m.id} {...menu.bind(m)} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-3 font-mono text-[13px] whitespace-nowrap text-muted">{m.code}</td>
                    <td className="px-4 py-3">
                      <Link href={`/stock/materials/${m.id}`} className="font-medium after:absolute after:inset-0">
                        {m.name}
                      </Link>
                      {m.brand && <span className="ms-2 text-muted">{m.brand}</span>}
                      {m.showInField && <FieldListTag className="ms-2 align-middle" />}
                      <StockFlags belowCritical={m.belowCritical} negative={m.negative} className="ms-2 align-middle" />
                      {m.archivedAt && <Badge className="ms-2">{tc('archived')}</Badge>}
                    </td>
                    {critical ? (
                      <>
                        <td className="px-4 py-3 text-end">
                          <Qty value={m.centralQuantity} unit={m.unit} />
                          {m.totalQuantity !== m.centralQuantity && <span className="block text-xs text-muted">{t('withVehicles', { qty: f.qtyUnit(m.totalQuantity, m.unit) })}</span>}
                        </td>
                        <td className="px-4 py-3 text-end text-muted">{m.criticalLevel === null ? '—' : <Qty value={m.criticalLevel} unit={m.unit} />}</td>
                        <td className="px-4 py-3 text-end font-semibold text-warning" data-testid="shortage">
                          {m.shortage == null ? '—' : <Qty value={m.shortage} unit={m.unit} />}
                          {m.onOrderQuantity != null && (
                            <span className="block text-xs font-normal whitespace-nowrap text-info" data-testid="on-order">{t('onOrder', { qty: f.qtyUnit(m.onOrderQuantity, m.unit) })}</span>
                          )}
                          {m.orderQuantity != null && m.orderQuantity > 0 && m.orderQuantity !== m.shortage && (
                            <span className="block text-xs font-normal whitespace-nowrap text-muted" data-testid="order-qty">{t('orderQty', { qty: f.qtyUnit(m.orderQuantity, m.unit) })}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted">
                          {m.defaultSupplier ? (
                            <>
                              <span className="block text-ink">{m.defaultSupplier}</span>
                              {m.lastPurchase?.supplier && m.lastPurchase.supplier !== m.defaultSupplier && (
                                <span className="block max-w-56 truncate text-xs" title={d.date(m.lastPurchase.at)}>{t('lastFrom', { supplier: m.lastPurchase.supplier })}</span>
                              )}
                            </>
                          ) : m.lastPurchase ? (
                            <>
                              <span className="block text-ink">{m.lastPurchase.supplier || t('noSupplier')}</span>
                              <span className="block text-xs">{d.date(m.lastPurchase.at)}</span>
                            </>
                          ) : (
                            t('neverPurchased')
                          )}
                        </td>
                        {withCost && (
                          <td className="px-4 py-3 text-end tabular-nums text-muted">
                            {m.lastPurchase?.unitCost == null ? '—' : f.money(m.lastPurchase.unitCost, m.currency)}
                          </td>
                        )}
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-3 text-muted">{m.category ?? '—'}</td>
                        <td className="px-4 py-3 text-end">
                          <Qty value={m.totalQuantity} unit={m.unit} />
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap text-muted">{m.warrantyYears === null ? '—' : t('warrantyYears', { years: m.warrantyYears })}</td>
                        {withCost && <td className="px-4 py-3 text-end tabular-nums text-muted">{f.money(m.stockValue, m.currency)}</td>}
                      </>
                    )}
                    <td className="pe-2 text-muted">{menu.button(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((m) => (
                <li key={m.id} {...menu.bind(m)} className="flex items-center pe-2 active:bg-canvas">
                  <Link href={`/stock/materials/${m.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{m.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {critical
                          ? [m.code, m.defaultSupplier ?? m.lastPurchase?.supplier].filter(Boolean).join(' · ')
                          : [m.code, m.category, m.brand].filter(Boolean).join(' · ')}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1 empty:hidden">
                        {m.showInField && <FieldListTag />}
                        <StockFlags belowCritical={m.belowCritical} negative={m.negative} />
                        {m.archivedAt && <Badge>{tc('archived')}</Badge>}
                      </span>
                    </span>
                    <span className="flex flex-col items-end text-end">
                      <Qty value={critical ? m.centralQuantity : m.totalQuantity} unit={m.unit} className="font-medium" />
                      {critical && m.shortage != null ? (
                        <span className="text-xs font-semibold text-warning">{m.onOrderQuantity != null ? <span className="text-info">{t('onOrder', { qty: f.qtyUnit(m.onOrderQuantity, m.unit) })}</span> : m.orderQuantity != null && m.orderQuantity !== m.shortage ? t('orderQty', { qty: f.qtyUnit(m.orderQuantity, m.unit) }) : t('shortageShort', { qty: f.qtyUnit(m.shortage, m.unit) })}</span>
                      ) : (
                        withCost && m.stockValue != null && <span className="text-xs text-muted tabular-nums">{f.money(m.stockValue, m.currency)}</span>
                      )}
                    </span>
                  </Link>
                  {menu.button(m)}
                </li>
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {tc('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

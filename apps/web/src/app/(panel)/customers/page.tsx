'use client';
import { SavedViews } from '@/components/saved-views';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Building, FilePlus2, FileText, PauseCircle, Phone, PlayCircle, Plus, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useErrorText } from '@/lib/errors';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { ARCHIVE_FILTERS, ListToolbar, type ArchiveFilter } from '@/components/registry/list-toolbar';
import { BalanceText } from '@/components/account/parts';
import { ProspectBadge } from '@/components/quotes/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Select } from '@/components/ui/field';
import { SortTh } from '@/components/ui/sort-th';
import { Badge, Card, EmptyState, PageHeader, Skeleton, InitialsTile, ActionsTh } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { formatPhone } from '@/lib/format';
import { useCan } from '@/lib/session';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import type { Customer, Page } from '@/lib/types';
import { LoadError } from '@/components/ui/load-error';

export default function CustomersPage() {
  return (
    <Suspense>
      <CustomersList />
    </Suspense>
  );
}

const CSTATUS = ['PROSPECT', 'all'] as const;

function CustomersList() {
  const t = useTranslations('customers');
  const tc = useTranslations('common');
  const tn = useTranslations('nav');
  const can = useCan();
  // 22.12.2026: süzgeçler adreste tutulur; cariye girip "‹ Cariler" ile dönünce aynı süzgeç açılır.
  const params = useSearchParams();
  const [archived, setArchived] = useState<ArchiveFilter>(() => pickParam(params, 'archived', ARCHIVE_FILTERS) || 'false');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [cstatus, setCstatus] = useState<'ACTIVE' | 'PROSPECT' | 'all'>(() => pickParam(params, 'status', CSTATUS) || 'ACTIVE');
  // Sütun başlığına tıklayınca sıralama (24.12.2026 denetim, ekran-masaustu-saha-04); adreste tutulur.
  const [sort, setSort] = useState(() => (/^-?[a-zA-Z]{1,20}$/.test(params.get('sort') ?? '') ? params.get('sort')! : ''));
  const query = useDeferredValue(q.trim());
  const urlFilters = new URLSearchParams();
  if (archived !== 'false') urlFilters.set('archived', archived);
  if (cstatus !== 'ACTIVE') urlFilters.set('status', cstatus);
  if (query) urlFilters.set('q', query);
  if (sort) urlFilters.set('sort', sort);
  useFiltersInUrl(urlFilters);

  const list = useInfiniteQuery({
    queryKey: ['customers', archived, query, cstatus, sort],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ archived, limit: '50', customerStatus: cstatus });
      if (query) p.set('q', query);
      if (sort) p.set('sort', sort);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<Customer>>(`/customers?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const showBalance = can('account.read') && rows.some((c) => c.balance !== undefined);
  const ta = useTranslations('account');
  const tm = useTranslations('recordMenu');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const setActive = async (c: Customer, active: boolean) => {
    try {
      await post(`/customers/${c.id}/${active ? 'reactivate' : 'deactivate'}`);
      toast.success(active ? ta('customer.reactivated') : ta('customer.deactivated'));
      void qc.invalidateQueries({ queryKey: ['customers'] });
      void qc.invalidateQueries({ queryKey: ['customer'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  // Basılı tutma menüsü (Cenk 22.12): cari kartındaki ve cari hesabındaki düğmelerle aynı kurallar.
  const menu = useRecordMenu<Customer>((c) => {
    const prospect = c.status === 'PROSPECT';
    const archived = !!c.archivedAt;
    const inactive = !!c.deactivatedAt;
    const phone = c.contact?.phone ?? c.phone;
    return {
      title: c.name,
      subtitle: [c.code, c.contactName].filter(Boolean).join(' · ') || undefined,
      icon: <Building />,
      actions: [
        phone && { key: 'call', label: tm('call'), icon: <Phone />, href: `tel:${phone}` },
        !prospect && !archived && can('account.read') && { key: 'statement', label: ta('statement.title'), icon: <FileText />, href: `/account/customers/${c.id}` },
        !prospect && !archived && can('payment.collect') && { key: 'collect', label: ta('payments.new'), icon: <Banknote />, href: `/account/payments/new?customer=${c.id}` },
        !archived && can('quote.create') && { key: 'quote', label: tm('newQuote'), icon: <FilePlus2 />, href: `/quotes/new?customer=${c.id}` },
        can('customer.archive') && !archived && !prospect && inactive && { key: 'reactivate', label: ta('customer.reactivate'), icon: <PlayCircle />, onSelect: () => void setActive(c, true) },
        can('customer.archive') &&
          !archived &&
          !prospect &&
          !inactive && {
            key: 'deactivate',
            label: ta('customer.deactivate'),
            icon: <PauseCircle />,
            danger: true,
            onSelect: () => confirm({ title: ta('customer.deactivateTitle'), description: ta('customer.deactivateText'), confirmLabel: ta('customer.deactivate'), danger: true, run: () => setActive(c, false) }),
          },
      ],
    };
  });

  return (
    <div>
      {menu.element}
      {dialog}
      <PageHeader
        icon={<Building />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {can('customer.import') && (
              <LinkButton href="/import" variant="secondary">
                <Upload className="size-4" aria-hidden />
                {tn('import')}
              </LinkButton>
            )}
            {can('customer.create') && (
              <LinkButton href="/customers/new">
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </LinkButton>
            )}
          </>
        }
      />
      <SavedViews path="/customers" />
      <Card>
        <ListToolbar
          archived={archived}
          onArchived={setArchived}
          q={q}
          onQ={setQ}
          placeholder={t('search')}
          chips={cstatus !== 'ACTIVE' ? [{ key: 'status', label: cstatus === 'PROSPECT' ? t('statusFilterProspect') : `${t('statusFilter')}: ${tc('all')}`, onRemove: () => setCstatus('ACTIVE') }] : []}
          onClear={() => setCstatus('ACTIVE')}
        >
          <Select aria-label={t('statusFilter')} value={cstatus} onChange={(e) => setCstatus(e.target.value as typeof cstatus)} className="h-10 w-auto! min-w-32">
            <option value="ACTIVE">{t('statusFilterActive')}</option>
            <option value="PROSPECT">{t('statusFilterProspect')}</option>
            <option value="all">{tc('all')}</option>
          </Select>
        </ListToolbar>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Building className="size-8" />}
            title={query || cstatus !== 'ACTIVE' ? t('emptySearch') : t('empty')}
            description={query || cstatus !== 'ACTIVE' ? undefined : t('emptyHint')}
            action={
              (query || cstatus !== 'ACTIVE') && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setCstatus('ACTIVE');
                  }}
                >
                  {can('customer.create') && (
                    <LinkButton href="/customers/new">
                      <Plus className="size-4" aria-hidden />
                      {t('new')}
                    </LinkButton>
                  )}
                </ClearSearch>
              )
            }
          />
        ) : (
          <>
            {/* test-06: dikey tablette (768-1023 px) tablo karta sığmayınca sayfayı yana taşırmasın; kart içinde kayar (relative: gizli başlık yazısı da kutunun içinde kalsın). */}
            <div className="relative hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <SortTh k="name" sort={sort || 'name'} onSort={setSort}>{t('col.name')}</SortTh>
                  <SortTh k="contact" sort={sort} onSort={setSort}>{t('col.contact')}</SortTh>
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.phone')}</th>
                  <SortTh k="buildings" sort={sort} onSort={setSort} end firstDesc>{t('col.buildings')}</SortTh>
                  <SortTh k="elevators" sort={sort} onSort={setSort} end firstDesc>{t('col.elevators')}</SortTh>
                  {showBalance && <th className="px-4 py-2.5 text-end font-medium">{t('col.balance')}</th>}
                  <ActionsTh className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => (
                  <tr key={c.id} {...menu.bind(c)} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <InitialsTile name={c.name} />
                        {/* Uzun ad tek satırda kısalır (üzerine gelince tamamı); diğer sütunları daraltmaz. Cari kodu adın altında. */}
                        <div className="min-w-0">
                          <span className="flex min-w-0 items-center">
                            <Link href={`/customers/${c.id}`} title={c.name} className="max-w-[26rem] truncate font-medium after:absolute after:inset-0 min-[1700px]:max-w-[44rem]">
                              {c.name}
                            </Link>
                            {c.isManagementCompany && <Badge tone="brand" className="ms-2 shrink-0">{t('kind.MANAGEMENT.label')}</Badge>}
                            <ProspectBadge status={c.status} className="ms-2 shrink-0" />
                            {c.archivedAt && <Badge className="ms-2 shrink-0">{tc('archived')}</Badge>}
                          </span>
                          {(c.code || c.parent) && (
                            <span className="block max-w-[26rem] truncate text-xs text-muted">
                              {c.code && <span className="font-mono">{c.code}</span>}
                              {c.code && c.parent && ' · '}
                              {c.parent?.name}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">{c.contactName ?? '—'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">
                      <span className="ltr-nums">{c.phone ? formatPhone(c.phone) : '—'}</span>
                    </td>
                    <td className="px-4 py-3 text-end tabular-nums">{c.isManagementCompany ? <span className="text-muted">—</span> : c.buildingCount}</td>
                    <td className="px-4 py-3 text-end tabular-nums">{c.isManagementCompany ? <span className="text-muted">—</span> : c.elevatorCount}</td>
                    {showBalance && <td className="px-4 py-3 text-end whitespace-nowrap">{c.balance !== undefined && c.status !== 'PROSPECT' ? <BalanceText value={c.balance} /> : <span className="text-muted">—</span>}</td>}
                    <td className="pe-2 text-muted">{menu.button(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((c) => (
                <li key={c.id} {...menu.bind(c)} className="flex items-center pe-2 active:bg-canvas">
                  <Link href={`/customers/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {[c.code, c.contactName].filter(Boolean).join(' · ') || '—'}
                      </span>
                      <span className="block truncate text-sm text-muted">{c.isManagementCompany ? t('kind.MANAGEMENT.label') : [t('counts', { buildings: c.buildingCount, elevators: c.elevatorCount }), c.parent?.name].filter(Boolean).join(' · ')}</span>
                    </span>
                    <ProspectBadge status={c.status} />
                    {c.archivedAt && <Badge>{tc('archived')}</Badge>}
                  </Link>
                  {menu.button(c)}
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

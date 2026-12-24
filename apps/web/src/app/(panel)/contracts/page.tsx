'use client';
import { SavedViews } from '@/components/saved-views';
import { CONTRACT_SOURCES, CONTRACT_STATUSES, type ContractSource, type ContractStatus } from '@artlift/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarClock, CalendarX, ChevronRight, CircleCheckBig, FilePen, FileSignature, Plus, RefreshCw, Search, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, Suspense, useDeferredValue, useState } from 'react';
import { ContractStatusBadge, ProspectBadge } from '@/components/quotes/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import type { TenantSettingsView } from '@/lib/types';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useDay, useQuoteFormat, type ContractPage, type RenewalResult } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { pickParam, useFiltersInUrl } from '@/lib/url-filters';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';
import { ContractsTabs } from '@/components/section-tabs';
import { BulkPriceDialog } from '@/components/contracts-bulk-price';

/** Ar-Ge tur 8: "Bitişi yaklaşan" süresi (adreste `expiring=30|60|90`; eski `expiring=true` 30 gün). */
const EXPIRING_DAYS = ['30', '60', '90'] as const;
type ExpiringDays = (typeof EXPIRING_DAYS)[number];

const STAT_ICON: Record<ContractStatus, { icon: ReactNode; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  DRAFT: { icon: <FilePen />, tone: 'neutral' },
  ACTIVE: { icon: <CircleCheckBig />, tone: 'success' },
  EXPIRED: { icon: <CalendarX />, tone: 'warning' },
  TERMINATED: { icon: <Ban />, tone: 'danger' },
};

function ContractsList() {
  const t = useTranslations('contracts.list');
  const ts = useTranslations('contracts.status');
  const tsrc = useTranslations('contracts.source');
  const tk = useTranslations('contracts');
  const tr = useTranslations('contracts.renewal');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  // Denetim 24.12.2026 (urun-27): "Liftdesk'ten oluştur" yalnız Ayarlar'da açılmışsa görünür (varsayılan gizli).
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<TenantSettingsView>('/settings'), enabled: can('settings.read') && can('contract.import'), staleTime: 60_000 });
  const liftdeskTools = settings.data?.showLiftdeskTools === true;
  const f = useQuoteFormat();
  const day = useDay();
  const errorText = useErrorText();
  // 19.12.2026: süzgeçler adreste tutulur (kayda girip geri dönünce kaybolmaz).
  const params = useSearchParams();
  const [status, setStatus] = useState<ContractStatus | ''>(() => pickParam(params, 'status', CONTRACT_STATUSES));
  const [source, setSource] = useState<ContractSource | ''>(() => pickParam(params, 'source', CONTRACT_SOURCES));
  const [expiring, setExpiring] = useState<ExpiringDays | ''>(() => (params.get('expiring') === 'true' ? '30' : pickParam(params, 'expiring', EXPIRING_DAYS)));
  const [q, setQ] = useState(params.get('q') ?? '');
  const query = useDeferredValue(q.trim());
  const urlFilters = new URLSearchParams();
  if (status && !expiring) urlFilters.set('status', status);
  if (source) urlFilters.set('source', source);
  if (expiring) urlFilters.set('expiring', expiring);
  if (query) urlFilters.set('q', query);
  useFiltersInUrl(urlFilters);
  const [selected, setSelected] = useState<string[]>([]);
  const [renewOpen, setRenewOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const tb = useTranslations('contracts.bulkPrice');
  const [percent, setPercent] = useState('');
  const [busy, setBusy] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  const [result, setResult] = useState<RenewalResult | null>(null);
  const canRenew = can('contract.manage') && can('quote.create');

  const list = useInfiniteQuery({
    queryKey: ['contracts', status, source, expiring, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status && !expiring) p.set('status', status);
      if (source) p.set('source', source);
      if (expiring) p.set('expiringWithin', expiring);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<ContractPage>(`/contracts?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (status && !expiring) p.set('status', status);
    if (source) p.set('source', source);
    if (expiring) p.set('expiringWithin', expiring);
    if (query) p.set('q', query);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  const renewable = (s: ContractStatus) => s === 'ACTIVE' || s === 'EXPIRED';
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const number = (id: string) => rows.find((r) => r.id === id)?.number ?? '';

  const renew = async () => {
    setBusy(true);
    setRenewError(null);
    try {
      const r = await post<RenewalResult>('/contracts/renewal-quotes', { contractIds: selected, increasePercent: normDecimal(percent) ?? '0' });
      setResult(r);
      setRenewOpen(false);
      setSelected([]);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['contracts'] });
    } catch (e) {
      setRenewError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const ends = (r: (typeof rows)[number]) =>
    r.daysToEnd === null ? day(r.endDate) : r.daysToEnd < 0 ? t('ended', { date: day(r.endDate) }) : r.daysToEnd <= 30 ? t('endsIn', { days: r.daysToEnd }) : day(r.endDate);

  return (
    <div className="pb-20">
      <ContractsTabs />
      <PageHeader
        icon={<FileSignature />}
        title={t('title')}
        description={t('description')}
        stats={CONTRACT_STATUSES.map((s) => ({
          key: s,
          label: ts(s),
          value: counts ? counts[s] : '–',
          tone: STAT_ICON[s].tone,
          active: status === s && !expiring,
          onClick: () => {
            setExpiring('');
            setStatus(status === s ? '' : s);
          },
        }))}
        actions={
          <>
            <ExportButton reportKey="contracts" query={exportQuery} />
            {can('contract.manage') && can('contract.import') && liftdeskTools && (
              <LinkButton href="/contracts/liftdesk" variant="secondary">
                <Upload className="size-4" aria-hidden />
                {t('liftdesk')}
              </LinkButton>
            )}
            {can('contract.manage') && (
              <LinkButton href="/contracts/new">
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </LinkButton>
            )}
          </>
        }
      />
      <SavedViews path="/contracts" />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:flex-wrap sm:items-center">
              <div role="group" aria-label={t('expiringWithin')} className="flex items-center gap-1">
                <span className="inline-flex items-center gap-1.5 pe-1 text-sm text-muted">
                  <CalendarClock className="size-4" aria-hidden />
                  {t('expiring')}
                </span>
                {EXPIRING_DAYS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={expiring === d}
                    onClick={() => setExpiring(expiring === d ? '' : d)}
                    className={cn('inline-flex h-10 items-center justify-center rounded-lg border px-3 text-sm font-medium', expiring === d ? 'border-warning/50 bg-warning-soft text-warning' : 'border-line text-muted hover:text-ink')}
                  >
                    {t('expiringDays', { days: d })}
                  </button>
                ))}
              </div>
              {!expiring && (
                <Select aria-label={t('status')} value={status} onChange={(e) => setStatus(e.target.value as ContractStatus | '')} className="sm:w-auto sm:min-w-36">
                  <option value="">{t('allStatuses')}</option>
                  {CONTRACT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {ts(s)}
                    </option>
                  ))}
                </Select>
              )}
              <Select aria-label={t('source')} value={source} onChange={(e) => setSource(e.target.value as ContractSource | '')} className="sm:w-auto sm:min-w-36">
                <option value="">{t('allSources')}</option>
                {CONTRACT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {tsrc(s)}
                  </option>
                ))}
              </Select>
              <div className="relative sm:ms-auto sm:w-80">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" type="search" />
              </div>
            </div>
          }
          search={{ value: q, onChange: setQ, placeholder: t('search') }}
          chips={[
            ...(expiring ? [{ key: 'expiring', label: t('expiringChip', { days: expiring }), onRemove: () => setExpiring('') }] : []),
            ...(status && !expiring ? [{ key: 'status', label: `${t('status')}: ${ts(status)}`, onRemove: () => setStatus('') }] : []),
            ...(source ? [{ key: 'source', label: `${t('source')}: ${tsrc(source)}`, onRemove: () => setSource('') }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setExpiring('');
            setStatus('');
            setSource('');
          }}
        >
          <Field label={t('expiringWithin')}>
            {(id) => (
              <Select id={id} value={expiring} onChange={(e) => setExpiring(e.target.value as ExpiringDays | '')} className="h-11">
                <option value="">{t('expiringAll')}</option>
                {EXPIRING_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t('expiringDays', { days: d })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {!expiring && (
            <Field label={t('status')}>
              {(id) => (
                <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as ContractStatus | '')} className="h-11">
                  <option value="">{t('allStatuses')}</option>
                  {CONTRACT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {ts(s)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label={t('source')}>
            {(id) => (
              <Select id={id} value={source} onChange={(e) => setSource(e.target.value as ContractSource | '')} className="h-11">
                <option value="">{t('allSources')}</option>
                {CONTRACT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {tsrc(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </FilterBar>
        {expiring && <p className="border-b border-line px-4 py-2 text-[13px] text-muted">{t('expiringHint', { days: expiring })}</p>}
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
            icon={<FileSignature className="size-8" />}
            title={query || status || source || expiring ? t('emptySearch') : t('empty')}
            description={query || status || source || expiring ? undefined : t('emptyHint')}
            action={
              (query || status || source || expiring) && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setExpiring('');
                    setStatus('');
                    setSource('');
                  }}
                />
              )
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-1 hover:bg-canvas/60">
                  {canRenew && (
                    <label className="flex min-h-14 shrink-0 cursor-pointer items-center ps-4 pe-1" aria-label={t('select', { number: r.number })}>
                      <Checkbox checked={selected.includes(r.id)} disabled={!renewable(r.status)} onChange={() => toggle(r.id)} aria-label={t('select', { number: r.number })} />
                    </label>
                  )}
                  <Link href={`/contracts/${r.id}`} className={cn('flex min-w-0 flex-1 items-center gap-3 py-3 pe-4', !canRenew && 'ps-4')}>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium">{r.customer.name}</span>
                        <ProspectBadge status={r.customer.status} />
                      </span>
                      <span className="block truncate text-[13px] text-muted">
                        <span className="font-mono">{r.number}</span> · {tsrc(r.source)} · {t('elevatorCount', { count: r.elevatorCount })}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                        <ContractStatusBadge status={r.status} />
                        {r.priceReviewPending && <Badge tone="warning">{tk('priceReviewBadge')}</Badge>}
                        <span className={cn(r.daysToEnd !== null && r.daysToEnd <= 30 && 'font-medium text-warning')}>
                          {day(r.startDate)} – {ends(r)}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-end">
                      <span className="block font-medium tabular-nums">{f.money(r.monthlyTotal)}</span>
                      <span className="block text-xs text-muted">{t('perMonth')}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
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

      {selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
          <div className="flex items-center gap-3">
            <p className="me-auto text-sm">{t('selected', { count: selected.length })}</p>
            <Button variant="ghost" onClick={() => setSelected([])}>
              {tc('cancel')}
            </Button>
            <Button variant="secondary" className="h-12 px-4" onClick={() => setBulkOpen(true)}>
              {tb('button')}
            </Button>
            <Button className="h-12 px-5" onClick={() => setRenewOpen(true)}>
              <RefreshCw className="size-4" aria-hidden />
              {tr('button')}
            </Button>
          </div>
        </div>
      )}

      <BulkPriceDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        contractIds={selected}
        onApplied={() => {
          void qc.invalidateQueries({ queryKey: ['contracts'] });
          void qc.invalidateQueries({ queryKey: ['contract'] });
        }}
      />

      <Dialog
        open={renewOpen}
        onOpenChange={setRenewOpen}
        title={tr('title')}
        description={tr('description', { count: selected.length })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenewOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} disabled={normDecimal(percent) === null} onClick={renew}>
              {tr('create')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={tr('percent')} hint={tr('percentHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="25" dir="ltr" className="text-end" />}
          </Field>
          {renewError && <Alert>{renewError}</Alert>}
        </div>
      </Dialog>

      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)} title={tr('resultTitle')} size="md">
        {result && (
          <div className="flex flex-col gap-4 text-sm">
            {result.created.length > 0 && (
              <div>
                <p className="mb-1 font-medium">{tr('created', { count: result.created.length })}</p>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {result.created.map((c) => (
                    <li key={c.quoteId}>
                      <Link href={`/quotes/${c.quoteId}`} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-canvas">
                        <span>
                          <span className="font-mono font-medium">{c.number}</span>
                          <span className="block text-xs text-muted">{tr('createdRow', { contract: c.contractNumber, date: day(c.periodStart) })}</span>
                        </span>
                        <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.skipped.length > 0 && (
              <Alert tone="warning">
                <p className="font-medium">{tr('skipped', { count: result.skipped.length })}</p>
                <ul className="mt-1 list-disc ps-5">
                  {result.skipped.map((s) => (
                    <li key={s.contractId}>
                      {number(s.contractId) || s.contractId.slice(0, 8)}: {tr.has(`skip.${s.reason}`) ? tr(`skip.${s.reason}`) : s.reason}
                      {s.quoteId && (
                        <Link href={`/quotes/${s.quoteId}`} className="ms-1 underline">
                          {tr('openQuote')}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}

export default function ContractsPage() {
  return (
    <Suspense>
      <ContractsList />
    </Suspense>
  );
}

'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, BellRing, ChevronRight, Search, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useDeferredValue, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { BalanceText, useMoney } from '@/components/account/parts';
import { ListBar } from '@/components/ui/list-bar';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Input, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { fetchPage, type BalanceRow } from '@/lib/account';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';
import { useSearchInUrl } from '@/lib/url-filters';

const FILTERS = ['nonzero', 'debt', 'credit', 'all'] as const;
const BUCKETS = ['d0_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
/** 24.12.2026 denetim (ekran-masaustu-para-07): sütun başlığına tıklayınca sunucuda sıralama; genel toplam satırı. */
const SORT_KEYS = ['name', 'balance', ...BUCKETS] as const;
type BalanceTotals = { count: number; balance: string; aging: Record<(typeof BUCKETS)[number], string> };
type ReminderResult = { sent: { id: string; name: string }[]; skipped: { id: string; name: string; reason: string }[] };
type ReminderChannel = 'SMS' | 'EMAIL' | 'APP';
type ReminderPreview = { customers: number; app: { users: number; customers: number; pushOn: number; providerConfigured: boolean } };

/** Cari bakiyeleri: yaşlandırma, süzgeç, çoklu seçip ödeme hatırlatması. */
export default function AccountBalancesPage() {
  return (
    <Suspense>
      <AccountBalances />
    </Suspense>
  );
}

function AccountBalances() {
  const params = useSearchParams();
  const initialFilter = FILTERS.find((f) => f === params.get('filter')) ?? 'nonzero';
  const t = useTranslations('account');
  const tc = useTranslations('common');
  const can = useCan();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const [q, setQ] = useSearchInUrl();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>(initialFilter);
  const [sort, setSort] = useState(() => {
    const v = params.get('sort') ?? '';
    return (SORT_KEYS as readonly string[]).includes(v.replace(/^-/, '')) ? v : '';
  });
  useEffect(() => {
    const cur = new URLSearchParams(window.location.search);
    if ((cur.get('sort') ?? '') === sort) return;
    if (sort) cur.set('sort', sort);
    else cur.delete('sort');
    const qs = cur.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [sort]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<{ days: number; names: string[] } | null>(null);
  const [result, setResult] = useState<ReminderResult | null>(null);
  // Aşama 11: ofis hatırlatmayı gönderirken kanalı seçer (SMS ve/veya e-posta).
  const [choosing, setChoosing] = useState(false);
  const [channels, setChannels] = useState<ReminderChannel[]>(['SMS']);
  const toggleChannel = (c: ReminderChannel) => setChannels((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));
  // 22.12.2026: uygulama bildirimi seçeneği yalnız seçili carilerde uygulamaya giriş yapmış ödeme yetkilisi varsa açık.
  const preview = useQuery({
    queryKey: ['account', 'reminder-preview', picked],
    queryFn: () => post<ReminderPreview>('/account/reminders/preview', { customerIds: picked }),
    enabled: choosing && picked.length > 0,
  });
  const appReady = (preview.data?.app.users ?? 0) > 0;
  const sendChannels = channels.filter((c) => c !== 'APP' || appReady);
  const query = useDeferredValue(q.trim());
  const list = useInfiniteQuery({
    queryKey: ['account', 'balances', filter, query, sort],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ filter, limit: '50' });
      if (query) p.set('q', query);
      if (sort) p.set('sort', sort);
      if (pageParam) p.set('cursor', pageParam);
      return fetchPage<BalanceRow>(`/account/customers?${p}`) as Promise<Awaited<ReturnType<typeof fetchPage<BalanceRow>>> & { totals?: BalanceTotals }>;
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ filter, limit: '50' });
    if (query) p.set('q', query);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const totals = list.data?.pages[0]?.totals;
  /** Sıralama düğmesi: tutar sütunları ilk basışta büyükten küçüğe, ad A'dan Z'ye. */
  const sortButton = (k: (typeof SORT_KEYS)[number], label: ReactNode, end = true) => {
    const active = sort.replace(/^-/, '') === k || (!sort && k === 'name');
    const desc = sort.startsWith('-');
    const next = active ? (desc ? k : `-${k}`) : k === 'name' ? 'name' : `-${k}`;
    return (
      <span role="columnheader" aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'} className={end ? 'text-end' : undefined}>
        <button type="button" onClick={() => setSort(next === 'name' ? '' : next)} className={`inline-flex items-center gap-1 rounded hover:text-ink ${active ? 'text-ink' : ''} ${end ? 'flex-row-reverse' : ''}`}>
          {label}
          {active ? desc ? <ArrowDown className="size-3.5" aria-hidden /> : <ArrowUp className="size-3.5" aria-hidden /> : <span className="size-3.5" />}
        </button>
      </span>
    );
  };
  const canRemind = can('account.manage');
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const send = async (confirm: boolean) => {
    setBusy(true);
    try {
      const r = await post<ReminderResult>('/account/reminders', { customerIds: picked, confirm, channels: sendChannels });
      setRepeat(null);
      setChoosing(false);
      setResult(r);
      setPicked([]);
      void list.refetch();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REMINDER_RECENTLY_SENT') {
        const meta = e.body.meta as { days: number; customers: { name: string }[] };
        setChoosing(false);
        setRepeat({ days: meta.days, names: meta.customers.map((c) => c.name) });
      } else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-20">
      <PageHeader
        icon={<Wallet />}
        title={t('balances.title')}
        description={t('balances.description')}
        actions={
          <>
            <ExportButton reportKey="account-balances" query={exportQuery} />
            {can('payment.collect') &&
          can('payment.read') && (
            <LinkButton href="/account/payments/new">{t('payments.new')}</LinkButton>
          )}
          </>
        }
      />
      <Card>
        <ListBar className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('balances.search')} placeholder={t('balances.search')} className="ps-9" />
          </div>
          <Select aria-label={t('balances.filter')} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="sm:w-48">
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(`balances.filters.${f}`)}
              </option>
            ))}
          </Select>
        </ListBar>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Wallet />} title={t('balances.empty')} description={t('balances.emptyText')} />
        ) : (
          <>
            <div className="hidden grid-cols-[2rem_minmax(0,2fr)_repeat(5,minmax(0,1fr))_1.5rem] gap-3 border-b border-line px-4 py-2 text-xs font-medium text-muted lg:grid">
              <span />
              {sortButton('name', t('balances.customer'), false)}
              {sortButton('balance', t('balances.balance'))}
              {BUCKETS.map((b) => (
                <span key={b} className="contents">
                  {sortButton(b, t(`aging.${b}`))}
                </span>
              ))}
              <span />
            </div>
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.customer.id} className="grid grid-cols-[2rem_minmax(0,1fr)_1.5rem] items-center gap-3 px-4 py-3 lg:grid-cols-[2rem_minmax(0,2fr)_repeat(5,minmax(0,1fr))_1.5rem]">
                  <span>
                    {canRemind && (
                      <Checkbox aria-label={t('balances.select', { name: r.customer.name })} checked={picked.includes(r.customer.id)} onChange={() => toggle(r.customer.id)} />
                    )}
                  </span>
                  <Link href={`/account/customers/${r.customer.id}`} className="min-w-0 lg:contents">
                    <span className="block min-w-0">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        <span className="truncate">{r.customer.name}</span>
                        {r.customer.deactivatedAt && <Badge>{t('inactive')}</Badge>}
                      </span>
                      <span className="block truncate text-note text-muted">
                        {[r.customer.code, r.lastPaymentOn ? t('balances.lastPayment', { date: day(r.lastPaymentOn) }) : null, r.lastReminderAt ? t('balances.lastReminder', { date: day(r.lastReminderAt.slice(0, 10)) }) : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <span className="mt-1 block lg:hidden">
                        <BalanceText value={r.balance} />
                      </span>
                    </span>
                    <span className="hidden text-end lg:block">
                      <BalanceText value={r.balance} />
                    </span>
                    {BUCKETS.map((b) => (
                      <span key={b} className={`hidden text-end text-sm tabular-nums lg:block ${Number(r.aging[b]) > 0 && b !== 'd0_30' ? 'text-warning' : 'text-muted'}`}>
                        {Number(r.aging[b]) > 0 ? money(r.aging[b]) : '—'}
                      </span>
                    ))}
                  </Link>
                  <ChevronRight className="size-4 text-muted" aria-hidden />
                </li>
              ))}
            </ul>
            {totals && totals.count > 0 && (
              <div data-testid="balance-totals" className="grid grid-cols-[2rem_minmax(0,1fr)_1.5rem] items-center gap-3 border-t-2 border-line bg-canvas/60 px-4 py-3 font-semibold lg:grid-cols-[2rem_minmax(0,2fr)_repeat(5,minmax(0,1fr))_1.5rem]">
                <span />
                <span className="min-w-0 lg:contents">
                  <span className="block">{t('balances.total', { count: totals.count })}</span>
                  <span className="mt-1 block lg:mt-0 lg:text-end">
                    <BalanceText value={totals.balance} />
                  </span>
                  {BUCKETS.map((b) => (
                    <span key={b} className="hidden text-end text-sm tabular-nums lg:block">
                      {Number(totals.aging[b]) > 0 ? money(totals.aging[b]) : '—'}
                    </span>
                  ))}
                </span>
                <span />
              </div>
            )}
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

      {canRemind && picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)]">
          <div className="flex items-center justify-end gap-2">
            <p className="me-auto text-sm text-muted">{t('balances.selected', { count: picked.length })}</p>
            <Button variant="ghost" onClick={() => setPicked([])}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={() => setChoosing(true)}>
              <BellRing className="size-4" aria-hidden />
              {t('balances.remind')}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={choosing}
        onOpenChange={(o) => !busy && setChoosing(o)}
        title={t('balances.channelTitle')}
        description={t('balances.channelText', { count: picked.length })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setChoosing(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} disabled={!sendChannels.length} onClick={() => void send(false)}>
              <BellRing className="size-4" aria-hidden />
              {t('balances.sendReminder')}
            </Button>
          </>
        }
      >
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">{t('balances.channelTitle')}</legend>
          {(['SMS', 'EMAIL'] as const).map((c) => (
            <label key={c} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line px-4 py-2 has-checked:border-brand">
              <Checkbox checked={channels.includes(c)} onChange={() => toggleChannel(c)} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t(`balances.channel.${c}`)}</span>
                <span className="block text-note text-muted">{t(`balances.channelHint.${c}`)}</span>
              </span>
            </label>
          ))}
          <label className={`flex min-h-12 items-center gap-3 rounded-lg border border-line px-4 py-2 has-checked:border-brand ${appReady ? 'cursor-pointer' : 'opacity-70'}`}>
            <Checkbox checked={appReady && channels.includes('APP')} disabled={!appReady} onChange={() => toggleChannel('APP')} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t('balances.channel.APP')}</span>
              <span className="block text-note text-muted">{t('balances.channelHint.APP')}</span>
              <span className="mt-1 block text-note" data-testid="reminder-app-status">
                {preview.isLoading ? (
                  <span className="text-muted">{t('balances.appChecking')}</span>
                ) : preview.data && appReady ? (
                  <span className="text-success">{t('balances.appCount', { users: preview.data.app.users, customers: preview.data.app.customers, pushOn: preview.data.app.pushOn })}</span>
                ) : (
                  <span className="text-warning">{t('balances.appUnavailable')}</span>
                )}
              </span>
              {appReady && preview.data && !preview.data.app.providerConfigured && <span className="mt-1 block text-note text-muted">{t('balances.appNoProvider')}</span>}
            </span>
          </label>
        </fieldset>
      </Dialog>

      <Dialog
        open={!!repeat}
        onOpenChange={(o) => !o && setRepeat(null)}
        title={t('balances.remindAgainTitle')}
        description={repeat ? t('balances.remindAgainText', { days: repeat.days }) : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRepeat(null)}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={() => void send(true)}>
              {t('balances.remindAnyway')}
            </Button>
          </>
        }
      >
        <ul className="list-disc ps-5 text-sm">
          {repeat?.names.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </Dialog>

      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)} title={t('balances.remindDone', { count: result?.sent.length ?? 0 })}>
        {result && result.skipped.length > 0 && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-muted">{t('balances.remindSkipped')}</p>
            <ul className="flex flex-col gap-1">
              {result.skipped.map((s) => (
                <li key={s.id}>
                  {s.name}: <span className="text-muted">{t(`balances.skip.${s.reason as 'NO_PHONE'}`)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>
    </div>
  );
}

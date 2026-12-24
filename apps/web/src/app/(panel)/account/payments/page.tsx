'use client';
import { PAYMENT_METHODS, PAYMENT_SOURCES } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Banknote, FileDown, FileText, Plus, ReceiptText } from 'lucide-react';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PaymentStatusBadge, useMoney } from '@/components/account/parts';
import { Button, LinkButton } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton, type BandStat } from '@/components/ui/misc';
import { fetchPage, type Payment, type PaymentSummary } from '@/lib/account';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';

function Payments() {
  const t = useTranslations('account');
  const tc = useTranslations('common');
  const can = useCan();
  // Basılı tutma menüsü (Cenk 22.12): tahsilat sayfasındaki makbuz ve cari hesabı bağlantıları.
  const menu = useRecordMenu<Payment>((p) => ({
    title: `${p.number} · ${p.customer.name}`,
    subtitle: [money(p.amount), t(`method.${p.method}`)].join(' · '),
    icon: <ReceiptText />,
    actions: [
      { key: 'receipt', label: t('payments.receipt'), icon: <FileDown />, href: `/api/v1/payments/${p.id}/receipt.pdf`, newTab: true },
      can('account.read') && { key: 'statement', label: t('statement.title'), icon: <FileText />, href: `/account/customers/${p.customer.id}` },
      can('payment.collect') && { key: 'collect', label: t('payments.new'), icon: <Banknote />, href: `/account/payments/new?customer=${p.customer.id}` },
    ],
  }));
  const money = useMoney();
  const day = useDay();
  const params = useSearchParams();
  const customerId = params.get('customer') ?? '';
  const [method, setMethod] = useState('');
  const [source, setSource] = useState('');
  // Yönetim paneli tahsilat kutucuğu dönemle açar (?from=&to=).
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [undelivered, setUndelivered] = useState(params.get('undelivered') === '1' || params.get('undelivered') === 'true');
  const list = useInfiniteQuery({
    queryKey: ['account', 'payments', customerId, method, source, from, to, undelivered],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (customerId) p.set('customerId', customerId);
      if (method) p.set('method', method);
      if (source) p.set('source', source);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (undelivered) p.set('undelivered', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return fetchPage<Payment>(`/payments?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (customerId) p.set('customerId', customerId);
    if (method) p.set('method', method);
    if (source) p.set('source', source);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (undelivered) p.set('undelivered', 'true');
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  // Başlıktaki özet sayılar (denetim 24.12.2026, gorsel-13): listedeki süzgeçlerle toplam, nakit, havale/kart ve
  // personelin üzerinde bekleyen tutar. "Personelde bekleyen"e dokununca liste o süzgeçle açılır.
  const summary = useQuery({
    queryKey: ['account', 'payments', 'summary', customerId, method, source, from, to, undelivered],
    queryFn: () => api<PaymentSummary>(`/payments/summary?${exportQuery()}`),
  });
  const sm = summary.data;
  const stats: BandStat[] | undefined = sm && [
    { key: 'total', label: from || to ? t('payments.sum.period') : t('payments.sum.total'), value: money(sm.total) },
    { key: 'cash', label: t('payments.sum.cash'), value: money(sm.cash), tone: 'success' },
    { key: 'transferCard', label: t('payments.sum.transferCard'), value: money(sm.transferCard), tone: 'brand' },
    { key: 'staffHeld', label: t('payments.sum.staffHeld'), value: money(sm.staffHeld), tone: sm.staffHeldCount ? 'danger' : 'neutral', alert: sm.staffHeldCount > 0, active: undelivered, onClick: () => setUndelivered((v) => !v) },
  ];

  return (
    <div className="flex flex-col gap-4">
      {menu.element}
      <PageHeader
        icon={<ReceiptText />}
        title={t('payments.title')}
        description={t('payments.description')}
        stats={stats}
        statsPending
        actions={
          <>
            <ExportButton reportKey="payments" query={exportQuery} />
            {can('payment.collect') && (
            <LinkButton href={`/account/payments/new${customerId ? `?customer=${customerId}` : ''}`}>
              <Plus className="size-4" aria-hidden />
              {t('payments.new')}
            </LinkButton>
          )}
          </>
        }
      />
      <Card>
        <FilterBar
          desktop={
            <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Select aria-label={t('payments.method')} value={method} onChange={(e) => setMethod(e.target.value)} className="sm:w-44">
                <option value="">{t('payments.allMethods')}</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(`method.${m}`)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('payments.source')} value={source} onChange={(e) => setSource(e.target.value)} className="sm:w-40">
                <option value="">{t('payments.allSources')}</option>
                {PAYMENT_SOURCES.map((m) => (
                  <option key={m} value={m}>
                    {t(`source.${m}`)}
                  </option>
                ))}
              </Select>
              {/* Tarih kutularının başlığı görünür: hangisi başlangıç, hangisi bitiş belli olsun (gorsel-13). */}
              <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
                <label className="flex items-center gap-2 text-[0.8125rem] text-muted">
                  <span className="shrink-0">{t('statement.from')}</span>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="sm:w-40" />
                </label>
                <label className="flex items-center gap-2 text-[0.8125rem] text-muted">
                  <span className="shrink-0">{t('statement.to')}</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="sm:w-40" />
                </label>
              </div>
              <Checkbox label={t('payments.undeliveredOnly')} checked={undelivered} onChange={(e) => setUndelivered(e.target.checked)} />
              {customerId && (
                <LinkButton href="/account/payments" size="sm" variant="ghost">
                  {t('payments.clearCustomer')}
                </LinkButton>
              )}
            </div>
          }
          chips={[
            ...(method ? [{ key: 'method', label: `${t('payments.method')}: ${t(`method.${method as (typeof PAYMENT_METHODS)[number]}`)}`, onRemove: () => setMethod('') }] : []),
            ...(source ? [{ key: 'source', label: `${t('payments.source')}: ${t(`source.${source as (typeof PAYMENT_SOURCES)[number]}`)}`, onRemove: () => setSource('') }] : []),
            ...(from ? [{ key: 'from', label: `${t('statement.from')}: ${from}`, onRemove: () => setFrom('') }] : []),
            ...(to ? [{ key: 'to', label: `${t('statement.to')}: ${to}`, onRemove: () => setTo('') }] : []),
            ...(undelivered ? [{ key: 'undelivered', label: t('payments.undeliveredOnly'), onRemove: () => setUndelivered(false) }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setMethod('');
            setSource('');
            setFrom('');
            setTo('');
            setUndelivered(false);
          }}
          below={
            customerId && (
              <LinkButton href="/account/payments" size="sm" variant="ghost" className="self-start">
                {t('payments.clearCustomer')}
              </LinkButton>
            )
          }
        >
          <Field label={t('payments.method')}>
            {(id) => (
              <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)} className="h-11">
                <option value="">{t('payments.allMethods')}</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(`method.${m}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('payments.source')}>
            {(id) => (
              <Select id={id} value={source} onChange={(e) => setSource(e.target.value)} className="h-11">
                <option value="">{t('payments.allSources')}</option>
                {PAYMENT_SOURCES.map((m) => (
                  <option key={m} value={m}>
                    {t(`source.${m}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('statement.from')}>{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-11" />}</Field>
            <Field label={t('statement.to')}>{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-11" />}</Field>
          </div>
          <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-3 text-base">
            <Checkbox checked={undelivered} onChange={(e) => setUndelivered(e.target.checked)} className="size-5" />
            {t('payments.undeliveredOnly')}
          </label>
        </FilterBar>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<ReceiptText />} title={t('payments.empty')} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((p) => (
                <li key={p.id} {...menu.bind(p)} className="flex items-center pe-2 hover:bg-canvas/60">
                  <Link href={`/account/payments/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted">{p.number}</span>
                        <span className="truncate font-medium">{p.customer.name}</span>
                        <PaymentStatusBadge status={p.status} />
                        {p.undelivered && <Badge tone="warning">{(p.daysAtStaff ?? 0) > 0 ? t('payments.atStaff', { days: p.daysAtStaff ?? 0 }) : t('payments.atStaffToday')}</Badge>}
                        {p.cheque && <Badge>{t(`chequeStatus.${p.cheque.status}`)}</Badge>}
                      </span>
                      <span className="block truncate text-[0.8125rem] text-muted">
                        {/* Personel kasasının adı tahsil edenin adıyla aynıysa iki kez yazılmaz (ekran-masaustu-para-17). */}
                        {[day(p.paidOn), t(`method.${p.method}`), p.cashAccount.name, p.collectedBy ? (fullName(p.collectedBy) === p.cashAccount.name ? null : fullName(p.collectedBy)) : t(`source.${p.source}`)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className={`shrink-0 font-semibold tabular-nums ${p.status === 'REVERSED' ? 'text-muted line-through' : ''}`}>{money(p.amount)}</span>
                  </Link>
                  {menu.button(p)}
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

export default function PaymentsPage() {
  return (
    <Suspense>
      <Payments />
    </Suspense>
  );
}

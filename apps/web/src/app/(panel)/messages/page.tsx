'use client';
import { MESSAGE_CHANNELS, MESSAGE_KIND_KEYS, MESSAGE_STATUSES, type MessageChannel, type MessageKind, type MessageStatus } from '@artlift/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BellRing, ChevronDown, ChevronRight, Gauge, Mail, MessagesSquare, MessageSquareText, Search, Settings2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { ChannelIcon, MessageStatusBadge } from '@/components/messages/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { FilterBar, type FilterChip } from '@/components/ui/mobile-filters';
import { Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import { recipientText, type MessageRow, type MessageUsage } from '@/lib/messages';
import { useCan } from '@/lib/session';
import type { Page } from '@/lib/types';
import { LoadError } from '@/components/ui/load-error';
import { useSearchInUrl } from '@/lib/url-filters';

/** Bu ayın kullanım özeti: SMS (parça), sınır yüzdesi, e-posta ve anlık bildirim. */
function UsageTiles() {
  const t = useTranslations('messages.usage');
  const tk = useTranslations('messages.kind');
  const usage = useQuery({ queryKey: ['messages', 'usage'], queryFn: () => api<MessageUsage>('/messages/usage') });
  const u = usage.data;
  if (!u)
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
    );
  const pct = u.sms.percent;
  const pctTone = pct === null ? 'neutral' : pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : 'success';
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={<MessageSquareText />} label={t('sms', { messages: u.sms.messages })} value={u.sms.segments} />
        <StatTile
          icon={<Gauge />}
          tone={pctTone}
          alert={pct !== null && pct >= 100}
          label={u.sms.limit ? t('limitOf', { limit: u.sms.limit }) : t('noLimitLabel')}
          value={pct === null ? t('noLimit') : `%${pct}`}
        />
        <StatTile icon={<Mail />} tone={u.email.configured ? 'brand' : 'warning'} label={u.email.configured ? t('email') : t('emailOff')} value={u.email.sent} />
        <StatTile icon={<BellRing />} tone={u.push.configured ? 'success' : 'warning'} label={t('push')} value={u.push.configured ? t('on') : t('off')} />
      </div>
      {(u.sms.byKind.length > 0 || u.sms.balance) && (
        <details className="group rounded-xl border border-line bg-surface">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <span className="flex-1">{t('byKind')}</span>
            {u.sms.balance && <span className="text-[0.8125rem] font-normal text-muted">{t('balance', { balance: u.sms.balance })}</span>}
            <ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="divide-y divide-line border-t border-line text-sm">
            {u.sms.byKind.map((k) => (
              <li key={k.kind} className="flex items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1 truncate">{tk(k.kind)}</span>
                <span className="text-muted tabular-nums">{t('kindLine', { messages: k.messages, segments: k.segments })}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function MessagesList() {
  const t = useTranslations('messages');
  const can = useCan();
  const d = useDate();
  const params = useSearchParams();
  const [channel, setChannel] = useState<MessageChannel | ''>((params.get('channel') as MessageChannel) ?? '');
  const [status, setStatus] = useState<MessageStatus | ''>((params.get('status') as MessageStatus) ?? '');
  const [kind, setKind] = useState<MessageKind | ''>((params.get('kind') as MessageKind) ?? '');
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [q, setQ] = useSearchInUrl();
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(params.get('customerId') ? { id: params.get('customerId')!, name: params.get('customerName') ?? '' } : null);
  const recipient = useDeferredValue(q.trim());

  const list = useInfiniteQuery({
    queryKey: ['messages', 'list', channel, status, kind, from, to, recipient, customer?.id],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (channel) p.set('channel', channel);
      if (status) p.set('status', status);
      if (kind) p.set('kind', kind);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      if (recipient) p.set('recipient', recipient);
      if (customer) p.set('customerId', customer.id);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page<MessageRow>>(`/messages?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = !!(channel || status || kind || from || to || recipient || customer);
  const clear = () => {
    setChannel('');
    setStatus('');
    setKind('');
    setFrom('');
    setTo('');
    setQ('');
    setCustomer(null);
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        icon={<MessagesSquare />}
        title={t('title')}
        description={t('description')}
        actions={
          can('message.settings') && (
            <LinkButton variant="secondary" href="/settings/message-templates">
              <Settings2 className="size-4" aria-hidden />
              {t('templatesLink')}
            </LinkButton>
          )
        }
      />
      <UsageTiles />
      <Card>
        <FilterBar
          desktop={
            <div className="grid grid-cols-2 gap-2 border-b border-line p-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="relative col-span-2 sm:col-span-3 lg:col-span-2">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('filter.recipient')} placeholder={t('filter.recipient')} className="ps-9" />
              </div>
              <Select aria-label={t('filter.channel')} value={channel} onChange={(e) => setChannel(e.target.value as MessageChannel)}>
                <option value="">{t('filter.allChannels')}</option>
                {MESSAGE_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {t(`channel.${c}`)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filter.status')} value={status} onChange={(e) => setStatus(e.target.value as MessageStatus)}>
                <option value="">{t('filter.allStatuses')}</option>
                {MESSAGE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('filter.kind')} value={kind} onChange={(e) => setKind(e.target.value as MessageKind)} className="col-span-2 sm:col-span-1">
                <option value="">{t('filter.allKinds')}</option>
                {MESSAGE_KIND_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kind.${k}`)}
                  </option>
                ))}
              </Select>
              <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-3 lg:col-span-6 lg:flex lg:items-center">
                <Input type="date" aria-label={t('filter.from')} title={t('filter.from')} value={from} onChange={(e) => setFrom(e.target.value)} className="lg:w-44" />
                <Input type="date" aria-label={t('filter.to')} title={t('filter.to')} value={to} onChange={(e) => setTo(e.target.value)} className="lg:w-44" />
                {customer && (
                  <span className="col-span-2 inline-flex h-10 items-center gap-2 rounded-lg bg-brand-soft ps-3 pe-1 text-sm text-brand-strong lg:col-span-1">
                    <span className="truncate">{t('filter.customer', { name: customer.name || '…' })}</span>
                    <button type="button" onClick={() => setCustomer(null)} className="flex size-8 items-center justify-center rounded-md hover:bg-brand/10" aria-label={t('filter.clearCustomer')}>
                      <X className="size-4" aria-hidden />
                    </button>
                  </span>
                )}
                {filtered && (
                  <Button variant="ghost" onClick={clear} className="col-span-2 lg:col-span-1 lg:ms-auto">
                    {t('filter.clear')}
                  </Button>
                )}
              </div>
            </div>
          }
          search={{ value: q, onChange: setQ, placeholder: t('filter.recipient') }}
          chips={[
            ...(channel ? [{ key: 'channel', label: `${t('filter.channel')}: ${t(`channel.${channel}`)}`, onRemove: () => setChannel('') }] : []),
            ...(status ? [{ key: 'status', label: `${t('filter.status')}: ${t(`status.${status}`)}`, onRemove: () => setStatus('') }] : []),
            ...(kind ? [{ key: 'kind', label: `${t('filter.kind')}: ${t(`kind.${kind}`)}`, onRemove: () => setKind('') }] : []),
            ...(from ? [{ key: 'from', label: `${t('filter.from')}: ${from}`, onRemove: () => setFrom('') }] : []),
            ...(to ? [{ key: 'to', label: `${t('filter.to')}: ${to}`, onRemove: () => setTo('') }] : []),
            ...(customer ? [{ key: 'customer', label: t('filter.customer', { name: customer.name || '…' }), onRemove: () => setCustomer(null) }] : []),
          ] satisfies FilterChip[]}
          onClear={() => {
            setChannel('');
            setStatus('');
            setKind('');
            setFrom('');
            setTo('');
            setCustomer(null);
          }}
        >
          <Field label={t('filter.channel')}>
            {(id) => (
              <Select id={id} value={channel} onChange={(e) => setChannel(e.target.value as MessageChannel)} className="h-11">
                <option value="">{t('filter.allChannels')}</option>
                {MESSAGE_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {t(`channel.${c}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('filter.status')}>
            {(id) => (
              <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as MessageStatus)} className="h-11">
                <option value="">{t('filter.allStatuses')}</option>
                {MESSAGE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('filter.kind')}>
            {(id) => (
              <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as MessageKind)} className="h-11">
                <option value="">{t('filter.allKinds')}</option>
                {MESSAGE_KIND_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kind.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('filter.from')}>{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-11" />}</Field>
            <Field label={t('filter.to')}>{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-11" />}</Field>
          </div>
        </FilterBar>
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
          <EmptyState icon={<MessagesSquare />} title={filtered ? t('emptyFiltered') : t('empty')} description={filtered ? undefined : t('emptyText')} />
        ) : (
          <>
            <div className="hidden grid-cols-[9rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem_3.5rem_1rem] gap-3 border-b border-line px-4 py-2 text-xs font-medium text-muted lg:grid">
              <span>{t('col.time')}</span>
              <span>{t('col.kind')}</span>
              <span>{t('col.recipient')}</span>
              <span>{t('col.customer')}</span>
              <span>{t('col.status')}</span>
              <span className="text-end">{t('col.attempts')}</span>
              <span />
            </div>
            <ul className="divide-y divide-line">
              {rows.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/messages/${m.id}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-canvas/60 active:bg-canvas lg:grid-cols-[9rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem_3.5rem_1rem]"
                  >
                    <span className="order-3 text-[0.8125rem] text-muted tabular-nums lg:order-none">{d.dateTime(m.createdAt)}</span>
                    <span className="order-1 flex min-w-0 items-center gap-2 font-medium lg:order-none">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" title={t(`channel.${m.channel}`)}>
                        <ChannelIcon channel={m.channel} />
                        <span className="sr-only">{t(`channel.${m.channel}`)}</span>
                      </span>
                      <span className="truncate">{t(`kind.${m.kind}`)}</span>
                    </span>
                    <span dir="ltr" className={`order-4 col-span-2 truncate text-start text-[0.8125rem] text-muted lg:order-none lg:col-span-1 lg:block lg:text-sm rtl:text-end ${m.to ? '' : 'max-lg:hidden'}`}>
                      {recipientText(m)}
                    </span>
                    <span className="order-5 col-span-2 truncate text-[0.8125rem] text-muted lg:order-none lg:col-span-1 lg:text-sm">{m.customer?.name ?? ''}</span>
                    <span className="order-2 lg:order-none">
                      <MessageStatusBadge m={m} />
                    </span>
                    <span className="hidden text-end text-sm text-muted tabular-nums lg:block">{m.attempts}</span>
                    <ChevronRight className="hidden size-4 text-muted lg:block rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="border-t border-line p-3 text-center">
                <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  {t('loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

/** Mesaj geçmişi (message.read): SMS, e-posta, anlık bildirim gönderim kaydı ve bu ayın kullanımı. */
export default function MessagesPage() {
  return (
    <Suspense>
      <MessagesList />
    </Suspense>
  );
}

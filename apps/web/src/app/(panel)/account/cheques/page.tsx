'use client';
import { CHEQUE_STATUSES, CHEQUE_TRANSITIONS, type ChequeStatus } from '@artlift/shared';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChequeStatusBadge, useMoney } from '@/components/account/parts';
import { Button, LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { fetchPage, type ChequeRow } from '@/lib/account';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { ExportButton } from '@/components/reports/parts';
import { LoadError } from '@/components/ui/load-error';

/** Çekler: durum (portföyde → bankaya verildi → tahsil edildi / karşılıksız), vade süzgeci. */
export default function ChequesPage() {
  const t = useTranslations('account');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const [status, setStatus] = useState('');
  const [due, setDue] = useState('');
  const [change, setChange] = useState<{ c: ChequeRow; to: ChequeStatus } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['account', 'cheques', status, due],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (due) p.set('dueWithin', due);
      if (pageParam) p.set('cursor', pageParam);
      return fetchPage<ChequeRow>(`/cheques?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  /** Ekrandaki süzgeçler: Excel'e aynen gider (sayfalama alanlarını sunucu yok sayar). */
  const exportQuery = () => {
    const p = new URLSearchParams({ limit: '50' });
    if (status) p.set('status', status);
    if (due) p.set('dueWithin', due);
    return p;
  };
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];

  const save = async () => {
    if (!change) return;
    setBusy(true);
    try {
      await post(`/cheques/${change.c.id}/status`, { status: change.to, note });
      toast.success(t('cheque.changed'));
      void qc.invalidateQueries({ queryKey: ['account'] });
      setChange(null);
      setNote('');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<Banknote />} title={t('cheque.listTitle')} description={t('cheque.listText')} actions={<ExportButton reportKey="cheques" query={exportQuery} />} />
      <Card>
        <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row">
          <Select aria-label={t('cheque.status')} value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-52">
            <option value="">{t('cheque.allStatuses')}</option>
            {CHEQUE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`chequeStatus.${s}`)}
              </option>
            ))}
          </Select>
          <Select aria-label={t('cheque.due')} value={due} onChange={(e) => setDue(e.target.value)} className="sm:w-52">
            <option value="">{t('cheque.dueAll')}</option>
            {['0', '7', '30'].map((d) => (
              <option key={d} value={d}>
                {d === '0' ? t('cheque.dueToday') : t('cheque.dueWithin', { days: Number(d) })}
              </option>
            ))}
          </Select>
        </div>
        {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
        {list.isLoading ? (
          <Skeleton className="m-4 h-32" />
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          // Boş liste kaydın nereden geleceğini söyler (gorsel-11); süzgeç açıksa onu temizleme düğmesi çıkar.
          <EmptyState
            icon={<Banknote />}
            title={status || due ? t('cheque.emptyFiltered') : t('cheque.empty')}
            description={status || due ? undefined : t('cheque.emptyHint')}
            action={
              status || due ? (
                <ClearSearch
                  onClear={() => {
                    setStatus('');
                    setDue('');
                  }}
                />
              ) : (
                can('payment.collect') && (
                  <LinkButton href="/account/payments/new">
                    <Plus className="size-4" aria-hidden />
                    {t('payments.new')}
                  </LinkButton>
                )
              )
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((c) => {
              const next = c.payment.reversed ? [] : CHEQUE_TRANSITIONS[c.status];
              return (
                <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{c.payment.customer.name}</span>
                      <ChequeStatusBadge status={c.status} />
                      {['IN_PORTFOLIO', 'DEPOSITED'].includes(c.status) && c.daysToDue <= 3 && (
                        <Badge tone={c.daysToDue < 0 ? 'danger' : 'warning'}>{c.daysToDue < 0 ? t('cheque.overdue', { days: -c.daysToDue }) : t('cheque.dueIn', { days: c.daysToDue })}</Badge>
                      )}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {t('cheque.line', { no: c.chequeNo, bank: c.bank || '—', due: day(c.dueOn) })} ·{' '}
                      <Link href={`/account/payments/${c.payment.id}`} className="text-brand hover:underline">
                        {c.payment.number}
                      </Link>
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{money(c.payment.amount)}</span>
                  {can('payment.manage') && next.length > 0 && (
                    <Select
                      aria-label={t('cheque.changeFor', { no: c.chequeNo })}
                      value=""
                      onChange={(e) => e.target.value && setChange({ c, to: e.target.value as ChequeStatus })}
                      className="sm:w-48"
                    >
                      <option value="">{t('cheque.changeStatus')}</option>
                      {next.map((s) => (
                        <option key={s} value={s}>
                          {t(`chequeStatus.${s}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t border-line p-3 text-center">
            <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {tc('loadMore')}
            </Button>
          </div>
        )}
      </Card>
      <Dialog
        open={!!change}
        onOpenChange={(o) => !o && !busy && setChange(null)}
        title={change ? t('cheque.changeTitle', { no: change.c.chequeNo, status: t(`chequeStatus.${change.to}`) }) : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setChange(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button variant={change?.to === 'BOUNCED' ? 'danger' : 'primary'} loading={busy} onClick={save}>
              {t('cheque.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {change?.to === 'BOUNCED' && <Alert tone="danger">{t('cheque.bouncedWarning')}</Alert>}
          <Field label={t('cheque.note')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
      </Dialog>
    </div>
  );
}

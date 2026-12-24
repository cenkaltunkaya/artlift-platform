'use client';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Globe, HandCoins, Landmark, Plus, UserRound, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MoneyInput, useMoney } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { fetchPage, type CashAccount, type CashAccountType, type CashMovement, type Payment } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso, useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { LoadError } from '@/components/ui/load-error';

const TYPE_ICON: Record<CashAccountType, typeof Wallet> = { CASH: Wallet, BANK: Landmark, STAFF: UserRound, ONLINE: Globe };
const ORDER: CashAccountType[] = ['CASH', 'BANK', 'STAFF', 'ONLINE'];

function useFormErrors() {
  const errorText = useErrorText();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
    else setFormError(errorText(e));
  };
  const reset = () => {
    setErrors({});
    setFormError('');
  };
  return { errors, formError, fail, reset };
}

function AccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('account.cash');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const f = useFormErrors();
  const [type, setType] = useState<'BANK' | 'CASH'>('BANK');
  const [name, setName] = useState('');
  const [iban, setIban] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    f.reset();
    try {
      await post('/cash-accounts', { type, name, iban, accountingCode: code });
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      toast.success(t('accountSaved'));
      setName('');
      setIban('');
      setCode('');
      onOpenChange(false);
    } catch (e) {
      f.fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('addAccount')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {t('saveAccount')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('type')}>
          {(id) => (
            <Select id={id} value={type} onChange={(e) => setType(e.target.value as 'BANK')}>
              <option value="BANK">{t('typeName.BANK')}</option>
              <option value="CASH">{t('typeName.CASH')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('name')} error={f.errors.name}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!f.errors.name} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {type === 'BANK' && (
          <Field label={t('iban')} error={f.errors.iban} hint={tc('optional')}>
            {(id, d) => <Input id={id} aria-describedby={d} dir="ltr" className="font-mono" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="TR" />}
          </Field>
        )}
        <Field label={t('accountingCode')} error={f.errors.accountingCode} hint={t('accountingCodeHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} value={code} onChange={(e) => setCode(e.target.value)} />}
        </Field>
        {f.formError && <p role="alert" className="text-[0.8125rem] text-danger">{f.formError}</p>}
      </div>
    </Dialog>
  );
}

function TransferDialog({ accounts, open, onOpenChange }: { accounts: CashAccount[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('account.cash');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const money = useMoney();
  const f = useFormErrors();
  const usable = accounts.filter((a) => !a.archivedAt);
  const [fromId, setFrom] = useState('');
  const [toId, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    f.reset();
    try {
      await post('/cash-accounts/transfer', { fromAccountId: fromId, toAccountId: toId, amount: normDecimal(amount) ?? amount, date, description });
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      void qc.invalidateQueries({ queryKey: ['cash-movements'] });
      toast.success(t('transferDone'));
      setAmount('');
      onOpenChange(false);
    } catch (e) {
      f.fail(e);
    } finally {
      setBusy(false);
    }
  };
  const opt = (a: CashAccount) => (
    <option key={a.id} value={a.id}>
      {a.name} ({money(a.balance)})
    </option>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('transfer')}
      description={t('transferText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save} disabled={!fromId || !toId}>
            {t('transferSave')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('from')} error={f.errors.fromAccountId}>
          {(id) => (
            <Select id={id} value={fromId} onChange={(e) => setFrom(e.target.value)}>
              <option value="">—</option>
              {usable.map(opt)}
            </Select>
          )}
        </Field>
        <Field label={t('to')} error={f.errors.toAccountId}>
          {(id) => (
            <Select id={id} value={toId} onChange={(e) => setTo(e.target.value)}>
              <option value="">—</option>
              {usable.filter((a) => a.type !== 'STAFF' && a.type !== 'ONLINE').map(opt)}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('amount')} error={f.errors.amount}>
            {(id, d) => <MoneyInput id={id} aria-describedby={d} value={amount} onChange={(e) => setAmount(e.target.value)} />}
          </Field>
          <Field label={t('date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
        <Field label={t('description')}>{(id) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        {f.formError && <p role="alert" className="text-[0.8125rem] text-danger">{f.formError}</p>}
      </div>
    </Dialog>
  );
}

/** Personel kasasından "teslim aldım": teslim edilmeyen tahsilatlar gün sayısıyla; seçilenler merkez kasaya (veya seçilen hesaba) geçer. */
function HandoverDialog({ staff, accounts, onOpenChange }: { staff: CashAccount | null; accounts: CashAccount[]; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('account.cash');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const ta = useTranslations('account');
  const list = useQuery({
    queryKey: ['account', 'payments', 'undelivered', staff?.id],
    queryFn: () => fetchPage<Payment>(`/payments?cashAccountId=${staff!.id}&undelivered=true&limit=200`),
    enabled: !!staff,
  });
  const items = list.data?.items ?? [];
  const [off, setOff] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((p) => !off.includes(p.id));
  const total = chosen.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0) / 100;
  const targets = accounts.filter((a) => !a.archivedAt && (a.type === 'CASH' || a.type === 'BANK'));
  const save = async () => {
    setBusy(true);
    try {
      const r = await post<{ count: number; total: string }>('/cash-accounts/handover', { paymentIds: chosen.map((p) => p.id), ...(target ? { targetAccountId: target } : {}) });
      toast.success(t('handoverDone', { count: r.count, amount: money(r.total) }));
      void qc.invalidateQueries({ queryKey: ['cash-accounts'] });
      void qc.invalidateQueries({ queryKey: ['cash-movements'] });
      void qc.invalidateQueries({ queryKey: ['account'] });
      setOff([]);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={!!staff}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('handoverTitle', { name: staff?.name ?? '' })}
      description={t('handoverText')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save} disabled={!chosen.length}>
            {t('handoverSave', { amount: money(total) })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {list.isLoading ? (
          <Skeleton className="h-24" />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">{t('handoverEmpty')}</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {items.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <Checkbox
                  aria-label={t('handoverPick', { number: p.number })}
                  checked={!off.includes(p.id)}
                  onChange={() => setOff((o) => (o.includes(p.id) ? o.filter((x) => x !== p.id) : [...o, p.id]))}
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate font-medium">{p.customer.name}</span>
                  <span className="text-xs text-muted">
                    {p.number} · {day(p.paidOn)} · {ta(`method.${p.method}`)}
                  </span>
                </span>
                {(p.daysAtStaff ?? 0) > 0 && <Badge tone={(p.daysAtStaff ?? 0) >= 3 ? 'danger' : 'warning'}>{t('days', { days: p.daysAtStaff ?? 0 })}</Badge>}
                <span className="font-semibold tabular-nums">{money(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        <Field label={t('handoverTarget')}>
          {(id) => (
            <Select id={id} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t('centralCash')}</option>
              {targets.filter((a) => !a.isDefault).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}

function Movements({ account }: { account: CashAccount }) {
  const t = useTranslations('account.cash');
  const tc = useTranslations('common');
  const money = useMoney();
  const day = useDay();
  const list = useInfiniteQuery({
    queryKey: ['cash-movements', account.id],
    queryFn: ({ pageParam }) => fetchPage<CashMovement>(`/cash-accounts/${account.id}/movements?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card>
      <CardHeader icon={<ArrowLeftRight />} title={t('movementsOf', { name: account.name })} description={account.iban ?? undefined} />
      {list.isError && list.data && <LoadError compact error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />}
      {list.isLoading ? (
        <Skeleton className="m-4 h-32" />
      ) : list.isError && !list.data ? (
        <LoadError error={list.error} retrying={list.isFetching} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title={t('noMovements')} />
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <span className="w-24 shrink-0 tabular-nums text-muted">{day(m.movedOn)}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t(`kind.${m.kind}`)}</span>
                <span className="block truncate text-xs text-muted">
                  {m.payment ? (
                    <Link href={`/account/payments/${m.payment.id}`} className="text-brand hover:underline">
                      {m.payment.number} · {m.payment.customer.name}
                    </Link>
                  ) : (
                    m.description || '—'
                  )}
                </span>
              </span>
              <span className={cn('font-semibold tabular-nums', Number(m.amount) < 0 ? 'text-danger' : 'text-success')}>{money(m.amount)}</span>
            </li>
          ))}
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
  );
}

/** Kasa ve bankalar: bakiyeler, hareketler, banka ekleme, virman, personel kasasından teslim alma. */
export default function CashPage() {
  const t = useTranslations('account.cash');
  const can = useCan();
  const money = useMoney();
  const accounts = useQuery({ queryKey: ['cash-accounts'], queryFn: () => api<CashAccount[]>('/cash-accounts') });
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [handover, setHandover] = useState<CashAccount | null>(null);
  const list = (accounts.data ?? []).filter((a) => !a.archivedAt || Number(a.balance) !== 0);
  const current = list.find((a) => a.id === selected) ?? list.find((a) => a.isDefault) ?? list[0];
  const manage = can('payment.manage');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={<Landmark />}
        title={t('title')}
        description={t('pageDescription')}
        actions={
          manage && (
            <>
              <Button variant="secondary" onClick={() => setTransfer(true)}>
                <ArrowLeftRight className="size-4" aria-hidden />
                {t('transfer')}
              </Button>
              <Button onClick={() => setAdding(true)}>
                <Plus className="size-4" aria-hidden />
                {t('addAccount')}
              </Button>
            </>
          )
        }
      />
      {/* Denetim 24.12.2026 (urun-06): bu ekran gider tutmaz; bakiye gerçek kasa/banka ile aynı sanılmasın. */}
      <div data-testid="cash-scope-note">
        <Alert tone="brand">{t('scopeNote')}</Alert>
      </div>
      {accounts.isLoading ? (
        <Skeleton className="h-48" />
      ) : (
        ORDER.map((type) => {
          const group = list.filter((a) => a.type === type);
          if (!group.length) return null;
          const Icon = TYPE_ICON[type];
          return (
            <section key={type} aria-labelledby={`grp-${type}`}>
              <h2 id={`grp-${type}`} className="mb-2 text-sm font-semibold text-muted">
                {t(`group.${type}`)}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {group.map((a) => (
                  <div key={a.id} role="group" aria-label={a.name} className={cn('flex flex-col gap-3 rounded-xl border bg-surface p-4', current?.id === a.id ? 'border-brand ring-1 ring-brand' : 'border-line')}>
                    <button type="button" aria-pressed={current?.id === a.id} onClick={() => setSelected(a.id)} className="flex items-center gap-3 text-start">
                      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                        <Icon className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{a.name}</span>
                        <span className="block text-xl font-semibold tabular-nums">{money(a.balance)}</span>
                        {a.chequeBalance && Number(a.chequeBalance) > 0 && (
                          <span className="block text-xs text-muted">{t('chequeSplit', { cash: money(a.cashBalance ?? a.balance), cheque: money(a.chequeBalance) })}</span>
                        )}
                      </span>
                      {a.isDefault && <Badge tone="brand">{t('central')}</Badge>}
                    </button>
                    {a.type === 'STAFF' && a.undeliveredCount > 0 && (
                      <div className="flex items-center gap-2">
                        <Badge tone="warning">{t('undelivered', { count: a.undeliveredCount })}</Badge>
                        {manage && (
                          <Button size="sm" className="ms-auto" onClick={() => setHandover(a)}>
                            <HandCoins className="size-4" aria-hidden />
                            {t('handover')}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })
      )}
      {current && <Movements key={current.id} account={current} />}
      <AccountDialog open={adding} onOpenChange={setAdding} />
      <TransferDialog accounts={list} open={transfer} onOpenChange={setTransfer} />
      <HandoverDialog staff={handover} accounts={list} onOpenChange={(o) => !o && setHandover(null)} />
    </div>
  );
}

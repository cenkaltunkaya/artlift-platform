'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Banknote,
  HandCoins,
  Hourglass,
  PencilLine,
  ReceiptText,
  Undo2,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Badge, Card, CardHeader, EmptyState, Skeleton, StatTile } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import type { CashAccount } from '@/lib/account';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Advance, StaffAccount } from '@/lib/staff';

type Mode = 'reimburse' | 'repay' | 'offset' | 'entry' | 'reverse';
/** Denetim backend-para-14: kasa satırları da (harcama iadesi, nakit iade, ödenmiş avans) gerekçeyle geri alınır. */
const REVERSIBLE = new Set(['DEDUCTION', 'ASSET_DAMAGE', 'ADJUSTMENT', 'REIMBURSED', 'CASH_REPAY', 'ADVANCE']);

/** Personel hesabı: avans borcu, iade bekleyen harcama, kasadaki tahsilat parası ve hareketler. */
export function AccountView({
  account,
  userId,
  onChanged,
}: {
  account: StaffAccount | undefined;
  userId: string;
  onChanged?: () => void;
}) {
  const t = useTranslations('hr.account');
  const tk = useTranslations('hr.account.kind');
  const tc = useTranslations('common');
  const can = useCan();
  const f = useQuoteFormat();
  const day = useDay();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const manage = can('advance.manage');
  const [mode, setMode] = useState<Mode | null>(null);
  const [row, setRow] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [cash, setCash] = useState('');
  const [advanceId, setAdvanceId] = useState('');
  const [note, setNote] = useState('');
  const [sign, setSign] = useState<'+' | '-'>('+');
  const [busy, setBusy] = useState(false);
  const accounts = useQuery({
    queryKey: ['cash-accounts'],
    queryFn: () => api<CashAccount[]>('/cash-accounts'),
    enabled: (mode === 'reimburse' || mode === 'repay') && can('payment.read'),
  });
  const advances = useQuery({
    queryKey: ['advances', 'user', userId],
    queryFn: () => api<Advance[]>(`/advances?userId=${userId}&status=PAID`),
    enabled: mode === 'offset' || mode === 'repay',
  });
  if (!account) return <Skeleton className="h-48" />;

  const open = (m: Mode, id?: string) => {
    setMode(m);
    setRow(id ?? null);
    setAmount('');
    setNote('');
    setAdvanceId('');
  };
  const submit = async () => {
    const value = normDecimal(amount);
    setBusy(true);
    try {
      if (mode === 'reimburse')
        await post(`/staff-accounts/${userId}/reimburse`, { amount: value, cashAccountId: cash, note });
      if (mode === 'repay')
        await post(`/staff-accounts/${userId}/repay`, {
          amount: value,
          cashAccountId: cash,
          advanceId: advanceId || undefined,
          note,
        });
      if (mode === 'offset') await post(`/staff-accounts/${userId}/offset`, { advanceId, amount: value });
      if (mode === 'entry')
        await post(`/staff-accounts/${userId}/entries`, {
          kind: 'ADJUSTMENT',
          amount: `${sign === '-' ? '-' : ''}${value}`,
          reason: note,
        });
      if (mode === 'reverse') await post(`/staff-ledger/${row}/reverse`, { reason: note });
      toast.success(t('saved'));
      setMode(null);
      void qc.invalidateQueries({ queryKey: ['staff-account'] });
      void qc.invalidateQueries({ queryKey: ['advances'] });
      onChanged?.();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const needsAmount = mode !== 'reverse';
  const needsCash = mode === 'reimburse' || mode === 'repay';
  const needsReason = mode === 'entry' || mode === 'reverse';
  const ready =
    (!needsAmount || Number(normDecimal(amount) ?? 0) > 0) &&
    (!needsCash || !!cash) &&
    (mode !== 'offset' || !!advanceId) &&
    (!needsReason || note.trim().length >= 3);
  const cashAccounts = (accounts.data ?? []).filter(
    (a) => (a.type === 'CASH' || a.type === 'BANK') && !a.archivedAt,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          icon={<HandCoins />}
          label={t('advanceDebt')}
          value={f.money(account.advanceDebt)}
          tone="warning"
        />
        <StatTile
          icon={<ReceiptText />}
          label={t('owedToStaff')}
          value={f.money(account.owedToStaff)}
          tone="success"
        />
        <StatTile
          icon={<Hourglass />}
          label={t('pendingExpenses', { count: account.pendingExpenses.count })}
          value={f.money(account.pendingExpenses.total)}
          tone="neutral"
        />
        <StatTile
          icon={<Wallet />}
          label={t('staffCash')}
          value={<span data-testid="staff-cash">{f.money(account.staffCash)}</span>}
          tone="brand"
        />
      </div>
      {manage && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => open('reimburse')}>
            <Banknote className="size-4" aria-hidden />
            {t('reimburse')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => open('repay')}>
            <HandCoins className="size-4" aria-hidden />
            {t('repay')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => open('offset')}>
            <ArrowLeftRight className="size-4" aria-hidden />
            {t('offset')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => open('entry')}>
            <PencilLine className="size-4" aria-hidden />
            {t('entry')}
          </Button>
        </div>
      )}
      <Card>
        <CardHeader title={t('entries')} description={t('entriesHint')} />
        {!account.entries.length ? (
          <EmptyState icon={<Wallet />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {account.entries.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {tk(e.kind)}
                    {e.reversed && (
                      <Badge tone="neutral" className="ms-2">
                        {t('reversed')}
                      </Badge>
                    )}
                  </span>
                  <span className="block truncate text-[0.8125rem] text-muted">
                    {day(e.entryDate)}
                    {e.reason ? ` · ${e.reason}` : ''}
                  </span>
                </span>
                <span
                  className={`font-semibold tabular-nums ${e.amount.startsWith('-') ? 'text-success' : 'text-warning'}`}
                >
                  {f.money(e.amount)}
                </span>
                {manage && REVERSIBLE.has(e.kind) && !e.reversed && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('reverse')}
                    onClick={() => open('reverse', e.id)}
                  >
                    <Undo2 className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-muted">{t('signNote')}</p>
      <Dialog
        open={!!mode}
        onOpenChange={(o) => !o && setMode(null)}
        title={mode ? t(mode) : ''}
        description={mode ? t(`${mode}Hint`) : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} disabled={!ready} onClick={submit}>
              {tc('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {mode === 'entry' && (
            <Field label={t('direction')}>
              {(id) => (
                <Select id={id} value={sign} onChange={(e) => setSign(e.target.value as '+' | '-')}>
                  <option value="+">{t('debit')}</option>
                  <option value="-">{t('credit')}</option>
                </Select>
              )}
            </Field>
          )}
          {(mode === 'offset' || mode === 'repay') && (
            <Field label={t('advance')}>
              {(id) => (
                <Select id={id} value={advanceId} onChange={(e) => setAdvanceId(e.target.value)}>
                  <option value="">{mode === 'repay' ? t('noAdvance') : '—'}</option>
                  {advances.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.number} · {f.money(a.outstanding)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {needsAmount && (
            <Field label={t('amount')}>
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              )}
            </Field>
          )}
          {needsCash && (
            <Field label={t('cashAccount')}>
              {(id) => (
                <Select id={id} value={cash} onChange={(e) => setCash(e.target.value)}>
                  <option value="">—</option>
                  {cashAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {f.money(a.balance)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {mode !== 'offset' && (
            <Field label={needsReason ? t('reason') : t('note')}>
              {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          )}
        </div>
      </Dialog>
    </div>
  );
}

'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Check, HandCoins, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { submitAction } from '@/lib/field-actions';
import type { CashAccount } from '@/lib/account';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso, useQuoteFormat } from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import { newClientId, type Advance } from '@/lib/staff';
import { SelfApprovalNote } from './parts';

/** Avans talebi: tutar, sebep, önerilen kesinti (tek seferde / N ayda). Ofis personel adına da girebilir. */
export function AdvanceForm({ userId, onDone, onQueued }: { userId?: string; onDone: (a: Advance) => void; /** Çekim yoktu: talep telefonda bekliyor (yalnız kişinin kendi talebi). */ onQueued?: () => void }) {
  const to = useTranslations('offline');
  const t = useTranslations('hr.advance');
  const errorText = useErrorText();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [installments, setInstallments] = useState('1');
  const [clientId] = useState(newClientId);
  const [busy, setBusy] = useState(false);
  const value = normDecimal(amount);
  const submit = async () => {
    setBusy(true);
    try {
      const body = { userId, amount: value, reason, installments: Number(installments) };
      let r: Advance;
      if (onQueued) {
        // Kişinin kendi talebi çekim yoksa telefonda bekler (aynı tekil kimlikle bir kez yazılır).
        const res = await submitAction<Advance>({ clientId, kind: 'advance', path: '/advances', body, label: reason.trim() || (value ?? '') });
        if (res.queued) {
          toast.warning(to('queued'));
          return onQueued();
        }
        r = res.result;
      } else r = await post<Advance>('/advances', { ...body, clientId });
      toast.success(t('sent', { number: r.number }));
      if (r.warnings?.includes('OPEN_ADVANCE')) toast.warning(t('openWarning'));
      onDone(r);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('amount')}>
        {(id) => (
          <Input
            id={id}
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="h-14 text-2xl font-semibold tabular-nums"
          />
        )}
      </Field>
      <Field label={t('reason')}>
        {(id) => (
          <Textarea
            id={id}
            rows={2}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
      <Field label={t('installments')} hint={t('installmentsHint')}>
        {(id, d) => (
          <Select
            id={id}
            aria-describedby={d}
            value={installments}
            onChange={(e) => setInstallments(e.target.value)}
            className="h-12"
          >
            {[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t('once') : t('months', { n })}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Button
        className="h-12 w-full text-base"
        loading={busy}
        disabled={!value || Number(value) <= 0 || reason.trim().length < 2}
        onClick={submit}
      >
        <HandCoins className="size-5" aria-hidden />
        {t('submit')}
      </Button>
    </div>
  );
}

/** Avans işlemleri: onay/ret (advance.manage), ödeme (kasa/banka seçilir), "maaştan düşüldü", geri çekme (talep eden). */
export function AdvanceActions({ advance, onChanged }: { advance: Advance; onChanged: () => void }) {
  const t = useTranslations('hr.advance');
  const tc = useTranslations('common');
  const can = useCan();
  const me = useMe();
  const f = useQuoteFormat();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const manage = can('advance.manage');
  // İç kontrol: kendi avans talebine karar verilemez (sunucu da engeller).
  const mine = advance.user?.id === me.user.id;
  const [mode, setMode] = useState<'approve' | 'reject' | 'pay' | null>(null);
  const [note, setNote] = useState('');
  const [installments, setInstallments] = useState(String(advance.installments));
  const [account, setAccount] = useState('');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const accounts = useQuery({
    queryKey: ['cash-accounts'],
    queryFn: () => api<CashAccount[]>('/cash-accounts'),
    enabled: mode === 'pay' && can('payment.read'),
  });
  const usable = (accounts.data ?? []).filter(
    (a) => (a.type === 'CASH' || a.type === 'BANK') && !a.archivedAt,
  );

  const run = async (path: string, body: object, done: string) => {
    setBusy(true);
    try {
      await post(`/advances/${advance.id}/${path}`, body);
      toast.success(done);
      setMode(null);
      void qc.invalidateQueries({ queryKey: ['advances'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      onChanged();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {manage && advance.status === 'REQUESTED' && mine && <SelfApprovalNote />}
        {manage && advance.status === 'REQUESTED' && !mine && (
          <>
            <Button className="h-11" onClick={() => setMode('approve')}>
              <Check className="size-4" aria-hidden />
              {t('approve')}
            </Button>
            <Button className="h-11" variant="secondary" onClick={() => setMode('reject')}>
              <X className="size-4" aria-hidden />
              {t('reject')}
            </Button>
          </>
        )}
        {manage && advance.status === 'APPROVED' && (
          <Button className="h-11" onClick={() => setMode('pay')}>
            <Banknote className="size-4" aria-hidden />
            {t('pay')}
          </Button>
        )}
        {advance.status === 'REQUESTED' && mine && (
          <Button variant="secondary" onClick={() => run('cancel', {}, t('withdrawn'))} loading={busy}>
            {t('withdraw')}
          </Button>
        )}
      </div>
      <Dialog
        open={mode === 'approve' || mode === 'reject'}
        onOpenChange={(o) => !o && setMode(null)}
        icon={mode === 'approve' ? <Check /> : <X />}
        tone={mode === 'reject' ? 'danger' : 'brand'}
        title={`${advance.number} · ${f.money(advance.amount)}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button
              variant={mode === 'reject' ? 'danger' : 'primary'}
              loading={busy}
              onClick={() =>
                mode === 'approve'
                  ? run('approve', { note, installments: Number(installments) }, t('approved'))
                  : run('reject', { note }, t('rejected'))
              }
            >
              {mode === 'approve' ? t('approve') : t('reject')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {mode === 'approve' && (
            <Field label={t('installments')}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={24}
                  value={installments}
                  onChange={(e) => setInstallments(e.target.value)}
                  className="w-28!"
                />
              )}
            </Field>
          )}
          <Field label={t('decisionNote')}>
            {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
      <Dialog
        open={mode === 'pay'}
        onOpenChange={(o) => !o && setMode(null)}
        icon={<Banknote />}
        title={t('payTitle', { amount: f.money(advance.amount) })}
        description={t('payHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button
              loading={busy}
              disabled={!account}
              onClick={() => run('pay', { cashAccountId: account, paidOn }, t('paid'))}
            >
              {t('pay')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {!can('payment.read') && <Alert tone="warning">{t('noCashAccess')}</Alert>}
          <Field label={t('account')}>
            {(id) => (
              <Select id={id} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">—</option>
                {usable.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {f.money(a.balance)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('paidOn')}>
            {(id) => <Input id={id} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
    </>
  );
}

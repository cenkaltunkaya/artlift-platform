'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAccordionItem } from '@/components/ui/accordion';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso } from '@/lib/quotes';
import { ReceiptText, ScrollText, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { LinkButton } from '@/components/ui/button';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import type { AccountSummary, WorkOrderBilling } from '@/lib/account';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { BalanceText, MoneyInput, useMoney } from './parts';

/** Cari kartında bakiye özeti: bakiye, açık borç, avans, Açılış Fişi, son tahsilat; ekstre ve tahsilat kısayolları. */
export function BalanceSummaryCard({ customerId }: { customerId: string }) {
  const t = useTranslations('account');
  const can = useCan();
  const money = useMoney();
  const day = useDay();
  // Telefonda Ekstre ve Tahsilat gir sayfanın üstündeki hızlı kutularda; kartta yinelenmez.
  const folding = !!useAccordionItem();
  const q = useQuery({ queryKey: ['account', 'summary', customerId], queryFn: () => api<AccountSummary>(`/account/customers/${customerId}`) });
  const s = q.data;
  return (
    <Card>
      <CardHeader
        icon={<Wallet />}
        title={t('summary.title')}
        summary={s ? <BalanceText value={s.balance} /> : undefined}
        actions={
          !folding && <>
            <LinkButton href={`/account/customers/${customerId}`} size="sm" variant="secondary">
              <ScrollText className="size-4" aria-hidden />
              {t('summary.statement')}
            </LinkButton>
            {can('payment.collect') && can('payment.read') && (
              <LinkButton href={`/account/payments/new?customer=${customerId}`} size="sm">
                <ReceiptText className="size-4" aria-hidden />
                {t('payments.new')}
              </LinkButton>
            )}
          </>
        }
      />
      {!s ? (
        <Skeleton className="m-5 h-16" />
      ) : (
        <div className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-4">
        {/* Açıklama satırı listenin dışında durur: tanım listesi yalnız başlık-değer çiftlerinden oluşur (hiz-erisilebilirlik-14). */}
        <dl className="contents">
          <div>
            <dt className="text-muted">{t('summary.balance')}</dt>
            <dd>
              <BalanceText value={s.balance} size="lg" />
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t('summary.openDebit')}</dt>
            <dd className="font-medium tabular-nums">{money(s.openDebit)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t('summary.unallocatedCredit')}</dt>
            <dd className="font-medium tabular-nums">{money(s.unallocatedCredit)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t('summary.lastPayment')}</dt>
            <dd className="font-medium">{s.lastPayment ? `${money(s.lastPayment.amount)} · ${day(s.lastPayment.paidOn)}` : '—'}</dd>
          </div>
        </dl>
          <div className="col-span-2 sm:col-span-4 text-note text-muted">
            {s.opening ? t('summary.openingShort', { number: s.opening.number, date: day(s.opening.date) }) : t('summary.noOpeningShort')}
            {/* Ar-Ge 19.12.2026: tıklanınca faturalanacaklar bu carinin bekleyen satırlarıyla açılır (aynı sayı). */}
            {s.toInvoiceCount > 0 && (
              <>
                {' · '}
                {can('account.read') ? (
                  <Link href={`/account/invoicing?customer=${s.customer.id}`} className="text-brand hover:underline">
                    {t('summary.toInvoice', { count: s.toInvoiceCount })}
                  </Link>
                ) : (
                  t('summary.toInvoice', { count: s.toInvoiceCount })
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/** İş emri detayında borç durumu: teklif + ek teklif toplamı, yazılan, kalan; kısmi borç (avans) yazma. */
export function WorkOrderBillingCard({ workOrderId, billingStatus, canPartial }: { workOrderId: string; billingStatus: string | null; canPartial: boolean }) {
  const t = useTranslations('account.pending');
  const tc = useTranslations('common');
  const money = useMoney();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [net, setNet] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayIso());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      await post(`/account/work-orders/${workOrderId}/partial`, { netAmount: normDecimal(net) ?? net, description, entryDate: date });
      toast.success(t('partialDone'));
      setOpen(false);
      setNet('');
      setDescription('');
      void qc.invalidateQueries({ queryKey: ['account'] });
      void qc.invalidateQueries({ queryKey: ['work-order'] });
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Denetim backend-para-09: teslim edilmiş iş emrinin borcu ters kaydedildiyse kalan tutar elle yeniden yazılır.
  const [remOpen, setRemOpen] = useState(false);
  const chargeRemaining = async () => {
    setBusy(true);
    try {
      await post(`/account/work-orders/${workOrderId}/charge-remaining`, { entryDate: date });
      toast.success(t('chargeRemainingDone'));
      setRemOpen(false);
      void qc.invalidateQueries({ queryKey: ['account'] });
      void qc.invalidateQueries({ queryKey: ['work-order'] });
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const status = billingStatus ?? 'NONE';
  // Tek iş emrinin borç özeti (kullanıcı denemesi, ofis-burak): eskiden liste uçundan süzülüyordu; borcu henüz
  // yazılmamış (NONE) iş emri listede olmadığından tekliften açılan iş emri "teklifi yok" görünüyordu.
  const q = useQuery({
    queryKey: ['account', 'work-orders', 'one', workOrderId],
    queryFn: () => api<WorkOrderBilling>(`/account/work-orders/${workOrderId}`),
  });
  const w = q.data;
  return (
    <Card>
      <CardHeader icon={<Wallet />} title={t('woCard')} description={t(`billing.${status as 'NONE'}`)} />
      {q.isLoading ? (
        <Skeleton className="m-5 h-16" />
      ) : !w || !w.hasQuote ? (
        <p className="p-5 text-sm text-muted">{t('woNoQuote')}</p>
      ) : (
        <div className="flex flex-col gap-3 p-5 text-sm">
          <dl className="grid grid-cols-3 gap-3">
            <div>
              <dt className="text-muted">{t('woTotal')}</dt>
              <dd className="font-medium tabular-nums">{money(w.total.total)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('woCharged')}</dt>
              <dd className="font-medium tabular-nums">{money(w.charged.total)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('woRemaining')}</dt>
              <dd className="font-medium tabular-nums">{money(w.remaining.total)}</dd>
            </div>
          </dl>
          {canPartial && w.status !== 'DELIVERED' && w.status !== 'CANCELLED' && Number(w.remaining.net) > 0 && (
            <Button size="sm" variant="secondary" className="self-start" onClick={() => setOpen(true)}>
              {t('partialOpen')}
            </Button>
          )}
          {canPartial && w.status === 'DELIVERED' && w.billingStatus !== 'DONE' && Number(w.remaining.net) > 0 && (
            <Button size="sm" variant="secondary" className="self-start" onClick={() => setRemOpen(true)}>
              {t('chargeRemaining')}
            </Button>
          )}
          <Dialog
            open={remOpen}
            onOpenChange={(o) => !busy && setRemOpen(o)}
            title={t('chargeRemaining')}
            description={t('chargeRemainingText', { amount: money(w.remaining.total) })}
            footer={
              <>
                <Button variant="secondary" onClick={() => setRemOpen(false)} disabled={busy}>
                  {tc('cancel')}
                </Button>
                <Button loading={busy} onClick={chargeRemaining}>
                  {t('partialSave')}
                </Button>
              </>
            }
          >
            <Field label={t('date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          </Dialog>
          <Dialog
            open={open}
            onOpenChange={(o) => !busy && setOpen(o)}
            title={t('partialTitle')}
            description={t('partialText', { amount: money(w.remaining.net) })}
            footer={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                  {tc('cancel')}
                </Button>
                <Button loading={busy} onClick={save}>
                  {t('partialSave')}
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-4">
              <Field label={t('netAmount')} error={errors.netAmount}>
                {(id, d) => <MoneyInput id={id} aria-describedby={d} value={net} onChange={(e) => setNet(e.target.value)} />}
              </Field>
              <Field label={t('partialDescription')} error={errors.description}>
                {(id, d) => <Input id={id} aria-describedby={d} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('partialDescriptionHint')} />}
              </Field>
              <Field label={t('date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            </div>
          </Dialog>
        </div>
      )}
    </Card>
  );
}

'use client';
import { EXPENSE_PAYMENT_SOURCES } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Check, CloudUpload, ReceiptText, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useMe } from '@/lib/session';
import { compressImage } from '@/lib/maintenance';
import { normDecimal, todayIso, useQuoteFormat } from '@/lib/quotes';
import {
  clearExpenseDraft,
  flushExpenses,
  loadExpenseDraft,
  newClientId,
  saveExpenseDraft,
  submitExpense,
  useExpenseQueue,
  type Expense,
  type ExpenseDraft,
  type PaymentSource,
} from '@/lib/staff';
import { SelfApprovalNote, useCategoryText } from './parts';
import { useStaffSettings } from './leave';

const PHOTO_MAX = 3;
const emptyDraft = (): ExpenseDraft => ({
  clientId: newClientId(),
  spentOn: todayIso(),
  category: '',
  amount: '',
  paymentSource: '',
  noReceiptReason: '',
  note: '',
  photos: [],
});

/** Bekleyen (çekim yokken girilmiş) harcamalar; çekim gelince kendiliğinden gönderilir. */
export function ExpenseQueueBanner({ onSent }: { onSent?: () => void }) {
  const t = useTranslations('hr.expense');
  const queue = useExpenseQueue();
  useEffect(() => {
    const flush = async () => {
      const n = await flushExpenses();
      if (n) {
        toast.success(t('sentLater', { count: n }));
        onSent?.();
      }
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [t, onSent]);
  if (!queue.length) return null;
  return (
    <Alert tone="warning">
      <span className="flex items-center gap-2">
        <CloudUpload className="size-4 shrink-0" aria-hidden />
        {t('waiting', { count: queue.length })}
      </span>
    </Alert>
  );
}

/**
 * Harcama girişi (tek ekran): fiş fotoğrafı, tutar, tür, ödeme şekli. Form telefonda taslak olarak saklanır;
 * çekim yoksa kayıt kuyrukta bekler ve bir kez gönderilir (clientId).
 */
export function ExpenseForm({ onDone }: { onDone: (r: { queued: boolean; expense?: Expense }) => void }) {
  const t = useTranslations('hr.expense');
  const tp = useTranslations('staff.paymentSource');
  const cat = useCategoryText();
  const errorText = useErrorText();
  const settings = useStaffSettings();
  const input = useRef<HTMLInputElement>(null);
  const [d, setD] = useState<ExpenseDraft>(emptyDraft);
  const [loaded, setLoaded] = useState(false);
  const [storageFull, setStorageFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    const saved = loadExpenseDraft();
    if (saved) setD(saved);
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) setStorageFull(!saveExpenseDraft(d));
  }, [d, loaded]);
  const update = (p: Partial<ExpenseDraft>) => setD((x) => ({ ...x, ...p }));

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const f of [...files].slice(0, PHOTO_MAX - d.photos.length)) {
      try {
        next.push(await compressImage(f));
      } catch {
        toast.error(t('photoError'));
      }
    }
    update({ photos: [...d.photos, ...next] });
    if (input.current) input.current.value = '';
  };

  const amount = normDecimal(d.amount);
  const errors = {
    amount: !amount || Number(amount) <= 0 ? 'errors.amount_positive' : undefined,
    category: !d.category ? 'errors.required' : undefined,
    paymentSource: !d.paymentSource ? 'errors.required' : undefined,
    noReceiptReason:
      !d.photos.length && d.noReceiptReason.trim().length < 3 ? 'errors.receipt_or_reason' : undefined,
  };
  const ok = !Object.values(errors).some(Boolean);

  const submit = async () => {
    setTouched(true);
    if (!ok) return;
    setBusy(true);
    try {
      const r = await submitExpense({
        clientId: d.clientId,
        data: {
          spentOn: d.spentOn,
          category: d.category,
          amount,
          paymentSource: d.paymentSource,
          noReceiptReason: d.photos.length ? '' : d.noReceiptReason,
          note: d.note,
        },
        photos: d.photos,
        label: d.amount,
      });
      clearExpenseDraft();
      setD(emptyDraft());
      setTouched(false);
      if (r.queued) toast.warning(t('queued'));
      else toast.success(t('sent', { number: r.expense?.number ?? '' }));
      onDone(r);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const err = (k: keyof typeof errors) => (touched ? errors[k] : undefined);
  const categories = settings.data?.expense.categories ?? [
    'FUEL',
    'TOLL_PARKING',
    'MATERIAL',
    'MEAL',
    'CARGO',
    'OTHER',
  ];

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">{t('receipt')}</h2>
        {d.photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {d.photos.map((p, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p}
                  alt={t('photoAlt', { n: i + 1 })}
                  className="aspect-square w-full rounded-lg object-cover"
                />
                <button
                  type="button"
                  aria-label={t('removePhoto', { n: i + 1 })}
                  onClick={() => update({ photos: d.photos.filter((_, j) => j !== i) })}
                  className="absolute end-1 top-1 flex size-8 items-center justify-center rounded-full bg-night/70 text-white"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          className="hidden"
          aria-label={t('addPhoto')}
          data-testid="receipt-input"
          onChange={(e) => void addPhotos(e.target.files)}
        />
        <Button
          variant={d.photos.length ? 'secondary' : 'primary'}
          size="lg" className="w-full"
          disabled={d.photos.length >= PHOTO_MAX}
          onClick={() => input.current?.click()}
        >
          <Camera className="size-5" aria-hidden />
          {t('addPhoto')}
        </Button>
        {!d.photos.length && (
          <Field label={t('noReceiptReason')} error={err('noReceiptReason')} hint={t('noReceiptHint')}>
            {(id, desc) => (
              <Input
                id={id}
                aria-describedby={desc}
                aria-invalid={!!err('noReceiptReason')}
                value={d.noReceiptReason}
                maxLength={300}
                onChange={(e) => update({ noReceiptReason: e.target.value })}
                className="h-12"
              />
            )}
          </Field>
        )}
        {storageFull && <Alert tone="warning">{t('storageFull')}</Alert>}
      </section>

      <Field label={t('amount')} error={err('amount')}>
        {(id, desc) => (
          <Input
            id={id}
            aria-describedby={desc}
            aria-invalid={!!err('amount')}
            inputMode="decimal"
            placeholder="0,00"
            value={d.amount}
            onChange={(e) => update({ amount: e.target.value })}
            className="h-14 text-2xl font-semibold tabular-nums"
          />
        )}
      </Field>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t('category')}</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('category')}>
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={d.category === c}
              onClick={() => update({ category: c })}
              className={cn(
                'h-12 rounded-lg border px-3 text-sm font-medium',
                d.category === c
                  ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand'
                  : 'border-line bg-surface',
              )}
            >
              {cat(c)}
            </button>
          ))}
        </div>
        {err('category') && <p className="mt-1 text-[0.8125rem] text-danger">{t('chooseCategory')}</p>}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t('paymentSource')}</legend>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('paymentSource')}>
          {EXPENSE_PAYMENT_SOURCES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={d.paymentSource === s}
              onClick={() => update({ paymentSource: s as PaymentSource })}
              className={cn(
                'flex min-h-12 flex-col items-start justify-center rounded-lg border px-3 py-2 text-start',
                d.paymentSource === s
                  ? 'border-brand bg-brand-soft ring-1 ring-brand'
                  : 'border-line bg-surface',
              )}
            >
              <span className="text-sm font-medium">{tp(s)}</span>
              <span className="text-xs text-muted">{t(`sourceHint.${s}`)}</span>
            </button>
          ))}
        </div>
        {err('paymentSource') && <p className="mt-1 text-[0.8125rem] text-danger">{t('chooseSource')}</p>}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('spentOn')}>
          {(id) => (
            <Input
              id={id}
              type="date"
              max={todayIso()}
              value={d.spentOn}
              onChange={(e) => update({ spentOn: e.target.value })}
              className="h-12"
            />
          )}
        </Field>
        <Field label={t('note')}>
          {(id) => (
            <Input
              id={id}
              value={d.note}
              maxLength={500}
              onChange={(e) => update({ note: e.target.value })}
              className="h-12"
            />
          )}
        </Field>
      </div>

      {/* Gönder düğmesi altta sabit (denetim 24.12.2026, ekran-telefon-07): telefonda ekranın altında kalıyordu. */}
      <div className="sticky bottom-[calc(var(--tabbar-h,0px)+0.5rem)] z-10 -mx-1 rounded-xl bg-surface/95 p-1 backdrop-blur">
        <Button className="h-14 w-full text-base" loading={busy} onClick={submit}>
          <ReceiptText className="size-5" aria-hidden />
          {t('submit')}
        </Button>
      </div>
    </div>
  );
}

/** Ofis: harcamayı onayla / reddet (ret gerekçesini teknisyen görür). */
export function ExpenseDecision({ expense, onChanged }: { expense: Expense; onChanged: () => void }) {
  const t = useTranslations('hr.expense');
  const me = useMe();
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const f = useQuoteFormat();
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await post(`/expenses/${expense.id}/${mode}`, { note });
      toast.success(mode === 'approve' ? t('approved') : t('rejected'));
      setMode(null);
      void qc.invalidateQueries({ queryKey: ['expenses'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      onChanged();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (expense.status !== 'SUBMITTED') return null;
  // İç kontrol: kendi harcamasına karar verilemez (sunucu da engeller); başka bir yetkili onaylar.
  if (expense.user?.id === me.user.id) return <SelfApprovalNote />;
  return (
    <>
      <div className="flex gap-2">
        <Button size="touch" className="flex-1 sm:flex-none" onClick={() => setMode('approve')}>
          <Check className="size-4" aria-hidden />
          {t('approve')}
        </Button>
        <Button size="touch" className="flex-1 sm:flex-none" variant="secondary" onClick={() => setMode('reject')}>
          <X className="size-4" aria-hidden />
          {t('reject')}
        </Button>
      </div>
      <Dialog
        open={!!mode}
        onOpenChange={(o) => !o && setMode(null)}
        icon={mode === 'approve' ? <Check /> : <X />}
        tone={mode === 'reject' ? 'danger' : 'brand'}
        title={
          mode === 'approve'
            ? t('approveTitle', { number: expense.number, amount: f.money(expense.amount) })
            : t('rejectTitle', { number: expense.number })
        }
        description={
          mode === 'approve' && expense.paymentSource === 'COLLECTION_CASH' ? t('cashHint') : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button variant={mode === 'reject' ? 'danger' : 'primary'} loading={busy} onClick={run}>
              {mode === 'approve' ? t('approve') : t('reject')}
            </Button>
          </>
        }
      >
        <Field label={t('decisionNote')}>
          {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </Dialog>
    </>
  );
}

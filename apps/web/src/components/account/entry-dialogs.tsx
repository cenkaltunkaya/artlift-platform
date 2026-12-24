'use client';
import { calculateCharge, moneyInputError, WITHHOLDING_TENTHS } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso } from '@/lib/quotes';
import { Alert } from '@/components/ui/misc';
import { MoneyInput, useMoney } from './parts';

/** Yön seçimi (borç/alacak) — iki büyük düğme. */
function SideToggle({ value, onChange, labels, name }: { value: 'DEBIT' | 'CREDIT'; onChange: (v: 'DEBIT' | 'CREDIT') => void; labels: [string, string]; name: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid grid-cols-2 gap-2">
      {(['DEBIT', 'CREDIT'] as const).map((v, i) => (
        <label
          key={v}
          className={cn(
            'flex h-11 cursor-pointer items-center justify-center rounded-lg border text-sm font-medium',
            value === v ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line hover:border-muted/50',
          )}
        >
          <input type="radio" className="sr-only" checked={value === v} onChange={() => onChange(v)} />
          {labels[i]}
        </label>
      ))}
    </div>
  );
}

/** Tekrar gönderim anahtarı (çift tıklama, yanıtı kaybolan istek): aynı form için aynı kalır, başarıdan sonra yenilenir. */
const newClientId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '');

/**
 * Elle borç / alacak (denetim ücreti, nakliye, iskonto, iade). Gerekçe zorunlu; tutar KDV hariç.
 * Tevkifat carinin kartındaki varsayılanla gelir (değiştirilebilir); net + KDV − tevkifat = toplam canlı yazar.
 * Geçmiş dönemden devreden borç elle borç olarak yazılmaz (ciroya girerdi): "Geçmiş dönemden devir" seçilince pencere
 * Açılış Fişine yönlendirir (`onCarryover`); carinin Açılış Fişi zaten varsa (`hasOpening`) kayıt yapılmaz.
 */
export function ManualEntryDialog({
  customerId,
  defaultWithholdingTenths = 0,
  open,
  onOpenChange,
  onDone,
  onCarryover,
  hasOpening = false,
}: {
  customerId: string;
  /** Carinin varsayılan tevkifatı (onda kaç) */
  defaultWithholdingTenths?: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
  onCarryover?: () => void;
  hasOpening?: boolean;
}) {
  const t = useTranslations('account.manual');
  const tco = useTranslations('account.carryover');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const money = useMoney();
  const [direction, setDirection] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [amount, setAmount] = useState('');
  const [vatRate, setVatRate] = useState('20');
  const [wh, setWh] = useState(defaultWithholdingTenths);
  const [description, setDescription] = useState('');
  const [entryDate, setEntryDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [invoice, setInvoice] = useState(true);
  // Kullanıcı denemesi (ofis-burak): aylık bakım ücreti elle yazılınca, bakım tamamlanınca kendiliğinden yazılan borçla
  // mükerrer oluyordu. Dönem verilirse sunucu o ayın bakım borcunu arar; varsa uyarır (onayla yazılır).
  const [isMaintenance, setIsMaintenance] = useState(false);
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [clientId, setClientId] = useState(newClientId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [carryover, setCarryover] = useState(false);
  const isCarryover = carryover && direction === 'DEBIT' && !!onCarryover;

  // Pencere her açılışta carinin varsayılan tevkifatıyla başlar (cari bilgisi pencereden sonra da gelebilir).
  useEffect(() => {
    if (open) setWh(defaultWithholdingTenths);
  }, [open, defaultWithholdingTenths]);

  const amountError = moneyInputError(amount);
  const preview = useMemo(() => {
    const n = normDecimal(amount);
    const r = normDecimal(vatRate);
    if (!n || amountError || !r || Number(r) > 100) return null;
    try {
      return calculateCharge({ amount: n, vatRate: r, addVat: true, withholdingTenths: wh });
    } catch {
      return null;
    }
  }, [amount, amountError, vatRate, wh]);

  const save = async (confirmDuplicate = false) => {
    if (amountError) return setErrors({ amount: amountError });
    setBusy(true);
    setErrors({});
    setFormError('');
    try {
      const maintenancePeriod = direction === 'DEBIT' && isMaintenance && /^\d{4}-\d{2}$/.test(period) ? period : undefined;
      await post('/account/entries', {
        customerId,
        direction,
        amount: normDecimal(amount) ?? amount,
        vatRate: normDecimal(vatRate) ?? vatRate,
        withholdingTenths: wh,
        description,
        entryDate,
        reason,
        invoice,
        ...(clientId ? { clientId } : {}),
        ...(maintenancePeriod ? { maintenancePeriod } : {}),
        ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
      });
      onOpenChange(false);
      setAmount('');
      setWh(defaultWithholdingTenths);
      setDescription('');
      setReason('');
      setIsMaintenance(false);
      setDuplicate(null);
      setClientId(newClientId());
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MAINTENANCE_ALREADY_CHARGED') setDuplicate(errorText(e));
      else if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Uyarıdan sonra form değişirse uyarı düşer; yeniden kaydetmede sunucu tekrar denetler.
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setDuplicate(null);
    };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('title')}
      description={t('text')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          {isCarryover ? (
            <Button
              disabled={hasOpening}
              onClick={() => {
                onOpenChange(false);
                setCarryover(false);
                onCarryover?.();
              }}
            >
              {tco('toOpening')}
            </Button>
          ) : duplicate ? (
            <Button loading={busy} variant="danger" onClick={() => void save(true)}>
              {t('confirmDuplicate')}
            </Button>
          ) : (
            <Button loading={busy} onClick={() => void save()}>
              {t('save')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SideToggle value={direction} onChange={edit(setDirection)} labels={[t('debit'), t('credit')]} name={t('direction')} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('amount')} error={errors.amount ?? amountError ?? undefined} className="sm:col-span-1">
            {(id, d) => <MoneyInput id={id} aria-describedby={d} aria-invalid={!!(errors.amount ?? amountError)} value={amount} onChange={(e) => setAmount(e.target.value)} />}
          </Field>
          <Field label={t('vatRate')} error={errors.vatRate}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={vatRate} onChange={(e) => setVatRate(e.target.value)} />}
          </Field>
          <Field label={t('withholding')} hint={defaultWithholdingTenths ? t('withholdingDefault', { tenths: defaultWithholdingTenths }) : undefined}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={wh} onChange={(e) => setWh(Number(e.target.value))}>
                {WITHHOLDING_TENTHS.map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? t('withholdingNone') : `${n}/10`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {preview && (
          <dl aria-label={t('previewTitle')} aria-live="polite" className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-line bg-canvas/50 p-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted">{t('previewNet')}</dt>
              <dd className="font-medium tabular-nums">{money(preview.net)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('previewVat')}</dt>
              <dd className="font-medium tabular-nums">{money(preview.vat)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('previewWithholding')}</dt>
              <dd className="font-medium tabular-nums">{preview.withholdingTenths ? `−${money(preview.withholding)}` : '—'}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('previewTotal')}</dt>
              <dd className="font-semibold tabular-nums">{money(preview.total)}</dd>
            </div>
          </dl>
        )}
        <Field label={t('description')} error={errors.description}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!errors.description} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('descriptionHint')} />}
        </Field>
        <Field label={t('date')} error={errors.entryDate}>
          {(id, d) => <Input id={id} aria-describedby={d} type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />}
        </Field>
        <Field label={t('reason')} error={errors.reason}>
          {(id, d) => <Textarea id={id} aria-describedby={d} aria-invalid={!!errors.reason} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <Checkbox label={t('invoice')} checked={invoice} onChange={(e) => setInvoice(e.target.checked)} />
        {direction === 'DEBIT' && onCarryover && (
          <div className="flex flex-col gap-3">
            <Checkbox label={tco('option')} checked={carryover} onChange={(e) => setCarryover(e.target.checked)} />
            {carryover && <Alert tone={hasOpening ? 'warning' : 'brand'}>{tco(hasOpening ? 'hasOpening' : 'hint')}</Alert>}
          </div>
        )}
        {direction === 'DEBIT' && (
          <div className="flex flex-col gap-3">
            <Checkbox label={t('isMaintenance')} checked={isMaintenance} onChange={(e) => edit(setIsMaintenance)(e.target.checked)} />
            {isMaintenance && (
              <Field label={t('maintenancePeriod')} hint={t('maintenanceHint')} error={errors.maintenancePeriod}>
                {(id, d) => <Input id={id} aria-describedby={d} type="month" value={period} onChange={(e) => edit(setPeriod)(e.target.value)} />}
              </Field>
            )}
          </div>
        )}
        {duplicate && (
          <Alert tone="warning">
            <span className="block font-medium">{t('duplicateTitle')}</span>
            <span className="block">{duplicate}</span>
          </Alert>
        )}
        {formError && (
          <p role="alert" className="text-[0.8125rem] text-danger">
            {formError}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Tek cariye Açılış Fişi (sonradan eklenen cari ya da geçmiş dönemden devir): devir bakiyesi, borçlu veya alacaklı. */
export function OpeningDialog({ customerId, open, onOpenChange, onDone }: { customerId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const t = useTranslations('account.openingSingle');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [side, setSide] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErrors({});
    setFormError('');
    const n = normDecimal(amount);
    const scaleError = moneyInputError(amount);
    if (scaleError || !n || Number(n) <= 0) {
      setErrors({ balance: scaleError ?? 'errors.amount_positive' });
      setBusy(false);
      return;
    }
    try {
      await post(`/account/customers/${customerId}/opening`, { date, balance: side === 'CREDIT' ? `-${n}` : n, note });
      onOpenChange(false);
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('title')}
      description={t('text')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SideToggle value={side} onChange={setSide} labels={[t('debit'), t('credit')]} name={t('side')} />
        <Field label={t('amount')} error={errors.balance}>
          {(id, d) => <MoneyInput id={id} aria-describedby={d} aria-invalid={!!errors.balance} value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
        <Field label={t('date')} hint={t('dateHint')} error={errors.date}>
          {(id, d) => <Input id={id} aria-describedby={d} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={t('note')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {formError && (
          <p role="alert" className="text-[0.8125rem] text-danger">
            {formError}
          </p>
        )}
      </div>
    </Dialog>
  );
}

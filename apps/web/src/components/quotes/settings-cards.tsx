'use client';
import { FileSignature, FileText } from 'lucide-react';
import { QUOTE_TYPES, type QuoteType } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, ApiError, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { normDecimal, type ContractSettingsView, type QuoteSettingsView } from '@/lib/quotes';
import { useCan } from '@/lib/session';

const intOk = (v: string, min: number, max: number) => /^\d{1,3}$/.test(v) && Number(v) >= min && Number(v) <= max;

/** Firma ayarları: teklif geçerliliği, hatırlatma günü, varsayılan KDV ve tipe göre şartlar metni. */
export function QuoteSettingsCard() {
  const q = useQuery({ queryKey: ['quote-settings'], queryFn: () => api<QuoteSettingsView>('/settings/quotes') });
  const t = useTranslations('quotes.settings');
  return (
    <Card>
      <CardHeader icon={<FileText />} title={t('title')} description={t('description')} />
      <div className="p-5">{q.data ? <QuoteSettingsForm initial={q.data} /> : <Skeleton className="h-40" />}</div>
    </Card>
  );
}

function QuoteSettingsForm({ initial }: { initial: QuoteSettingsView }) {
  const t = useTranslations('quotes.settings');
  const tt = useTranslations('quotes.type');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage');
  const [validity, setValidity] = useState(String(initial.validityDays));
  const [reminder, setReminder] = useState(String(initial.reminderDays));
  const [vat, setVat] = useState(String(initial.defaultVatRate));
  const [terms, setTerms] = useState<Record<QuoteType, string>>(initial.terms);
  const [busy, setBusy] = useState(false);
  const ok = intOk(validity, 1, 365) && intOk(reminder, 1, 90) && normDecimal(vat) !== null && Number(normDecimal(vat)) <= 100;
  const save = async () => {
    setBusy(true);
    try {
      const saved = await put<QuoteSettingsView>('/settings/quotes', { validityDays: Number(validity), reminderDays: Number(reminder), defaultVatRate: Number(normDecimal(vat)), terms });
      qc.setQueryData(['quote-settings'], saved);
      toast.success(tc('saved'));
    } catch (e) {
      toast.error(e instanceof ApiError ? errorText(e) : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('validityDays')}>{(id) => <Input id={id} inputMode="numeric" value={validity} disabled={!editable} aria-invalid={!intOk(validity, 1, 365)} onChange={(e) => setValidity(e.target.value.replace(/\D/g, ''))} dir="ltr" className="text-end" />}</Field>
        <Field label={t('reminderDays')} hint={t('reminderHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={reminder} disabled={!editable} aria-invalid={!intOk(reminder, 1, 90)} onChange={(e) => setReminder(e.target.value.replace(/\D/g, ''))} dir="ltr" className="text-end" />}
        </Field>
        <Field label={t('defaultVat')}>{(id) => <Input id={id} inputMode="decimal" value={vat} disabled={!editable} onChange={(e) => setVat(e.target.value)} dir="ltr" className="text-end" />}</Field>
      </div>
      <p className="text-sm font-medium">{t('terms')}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {QUOTE_TYPES.map((k) => (
          <Field key={k} label={t('termsFor', { type: tt(k) })}>
            {(id) => <Textarea id={id} rows={3} value={terms[k] ?? ''} disabled={!editable} onChange={(e) => setTerms((x) => ({ ...x, [k]: e.target.value }))} />}
          </Field>
        ))}
      </div>
      {editable && (
        <div className="flex justify-end">
          <Button loading={busy} disabled={!ok} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Firma ayarları: sözleşme bitiş uyarısı (gün) ve varsayılan şartlar. */
export function ContractSettingsCard() {
  const q = useQuery({ queryKey: ['contract-settings'], queryFn: () => api<ContractSettingsView>('/settings/contracts') });
  const t = useTranslations('contracts.settings');
  return (
    <Card>
      <CardHeader icon={<FileSignature />} title={t('title')} description={t('description')} />
      <div className="p-5">{q.data ? <ContractSettingsForm initial={q.data} /> : <Skeleton className="h-24" />}</div>
    </Card>
  );
}

function ContractSettingsForm({ initial }: { initial: ContractSettingsView }) {
  const t = useTranslations('contracts.settings');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage');
  const [days, setDays] = useState(String(initial.renewalWarningDays));
  const [terms, setTerms] = useState(initial.defaultTerms);
  const [percent, setPercent] = useState(initial.autoRenewalPercent ? String(Number(initial.autoRenewalPercent)).replace('.', ',') : '');
  const percentOk = !percent.trim() || (normDecimal(percent) !== null && Number(normDecimal(percent)) > 0);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await put<ContractSettingsView>('/settings/contracts', { renewalWarningDays: Number(days), defaultTerms: terms, autoRenewalPercent: percent.trim() ? normDecimal(percent) : null });
      qc.setQueryData(['contract-settings'], saved);
      toast.success(tc('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('warningDays')} hint={t('warningHint')} className="sm:max-w-xs">
        {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={days} disabled={!editable} aria-invalid={!intOk(days, 1, 180)} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} dir="ltr" className="text-end" />}
      </Field>
      <Field label={t('autoRenewalPercent')} hint={t('autoRenewalHint')} className="sm:max-w-xs">
        {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={percent} disabled={!editable} aria-invalid={!percentOk} onChange={(e) => setPercent(e.target.value)} dir="ltr" className="text-end" />}
      </Field>
      <Field label={t('defaultTerms')}>{(id) => <Textarea id={id} rows={3} value={terms} disabled={!editable} onChange={(e) => setTerms(e.target.value)} />}</Field>
      {editable && (
        <div className="flex justify-end">
          <Button loading={busy} disabled={!intOk(days, 1, 180) || !percentOk} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}

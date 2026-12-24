'use client';
import { DECISION_BY_ROLES, DECISION_CHANNELS, type DecisionByRole, type DecisionChannel } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, Download, MessageCircle, Paperclip, Share2, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { QuoteAmountBox } from '@/components/quotes/quote-view';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { todayIso, type QuoteDetail, type QuoteTotalsView } from '@/lib/quotes';
import type { Customer } from '@/lib/types';

/** Gönderilen teklifin paylaşımı: PDF indir, telefonun paylaş menüsü veya WhatsApp bağlantısı. SMS bilgisini de gösterir. */
export function ShareDialog({ quote, open, onOpenChange, justSent }: { quote: QuoteDetail; open: boolean; onOpenChange: (o: boolean) => void; justSent?: boolean }) {
  const t = useTranslations('quotes.share');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const customer = useQuery({ queryKey: ['customer', quote.customer.id], queryFn: () => api<Customer>(`/customers/${quote.customer.id}`), enabled: open });
  const pdfUrl = `/api/v1/quotes/${quote.id}/pdf`;
  const portalLink = typeof window === 'undefined' ? '' : `${window.location.origin}/portal/quotes/${quote.id}`;
  const text = t('message', { number: quote.displayNumber, customer: quote.customer.name, link: portalLink });
  const c = customer.data;
  const smsInfo = !c ? null : c.status === 'PROSPECT' ? t('smsProspect') : c.smsEnabled ? t('smsSent') : t('smsOff');

  const share = async () => {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(pdfUrl, { credentials: 'include', headers: { 'x-requested-with': 'artlift' } });
      const blob = await res.blob();
      const file = new File([blob], `${quote.displayNumber.replace(/[^\w-]+/g, '_')}.pdf`, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: quote.displayNumber, text });
      else if (navigator.share) await navigator.share({ title: quote.displayNumber, text });
      else setNote(t('shareUnsupported'));
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setNote(t('shareUnsupported'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={justSent ? t('sentTitle', { number: quote.displayNumber }) : t('title')} description={t('description')}>
      <div className="flex flex-col gap-3">
        {smsInfo && <Alert tone={c?.smsEnabled && c.status === 'ACTIVE' ? 'success' : 'warning'}>{smsInfo}</Alert>}
        <Button className="h-12 w-full text-base" loading={busy} onClick={share}>
          <Share2 className="size-5" aria-hidden />
          {t('share')}
        </Button>
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', className: 'h-12 w-full text-base' })}>
          <MessageCircle className="size-5" aria-hidden />
          {t('whatsapp')}
        </a>
        <a href={pdfUrl} download className={buttonClass({ variant: 'secondary', className: 'h-12 w-full text-base' })}>
          <Download className="size-5" aria-hidden />
          {t('download')}
        </a>
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
    </Dialog>
  );
}

/**
 * Ofisin "müşteri onayladı / reddetti" kaydı: kanal, onay veren kişi (ad, sıfat, aranan numara), not ve isteğe bağlı
 * imzalı belge (fotoğraf/PDF). Ek istekler 1: telefon ve yüz yüze yolda ad ve sıfat zorunludur (sunucu da denetler).
 * Kaydeden kişi ve zaman sunucuda yazılır; kayıt sonradan değiştirilemez.
 */
/** Karar penceresinin ihtiyaç duyduğu teklif bilgisi (ayrıntı sayfası ve Teklif takip satırı). */
export type DecisionQuote = {
  id: string;
  displayNumber: string;
  customer: { name: string };
  currency: string;
  addVat: boolean;
  totals: Pick<QuoteTotalsView, 'grandTotal' | 'totalWithVat' | 'withholdingTenths'>;
};

/**
 * `preset` (Teklif takip, 24.12.2026): karar satırdaki seçiciden gelir ve pencerede değiştirilmez. Reddedildi'de
 * red gerekçesi zorunludur (not alanına yazılır; sunucu kuralı değişmedi).
 */
export function DecisionDialog({
  quote,
  open,
  onOpenChange,
  onDone,
  preset,
}: {
  quote: DecisionQuote;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (q: QuoteDetail) => void;
  preset?: 'APPROVED' | 'REJECTED';
}) {
  const t = useTranslations('quotes.decision');
  const tch = useTranslations('quotes.channel');
  const trole = useTranslations('quotes.decisionByRole');
  const errorText = useErrorText();
  const [byName, setByName] = useState('');
  const [byRole, setByRole] = useState<DecisionByRole | null>(null);
  const [phone, setPhone] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | null>(preset ?? null);
  const [channel, setChannel] = useState<DecisionChannel | null>(null);
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Telefonla veya yüz yüze alınan kararda onay verenin adı ve sıfatı zorunlu (itirazda kanıt).
  const personRequired = channel === 'PHONE' || channel === 'IN_PERSON';
  const personMissing = personRequired && (byName.trim().length < 2 || !byRole);
  const reasonRequired = preset === 'REJECTED';
  const reasonMissing = reasonRequired && note.trim().length < 3;

  const submit = async () => {
    if (!decision || !channel || personMissing || reasonMissing) return;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const data = { decision, channel, note: note.trim(), byName: byName.trim(), byRole, phone: phone.trim() || null };
      let q: QuoteDetail;
      if (file) {
        const form = new FormData();
        form.append('data', JSON.stringify(data));
        form.append('document', file);
        q = await api<QuoteDetail>(`/quotes/${quote.id}/decision`, { method: 'POST', form });
      } else q = await api<QuoteDetail>(`/quotes/${quote.id}/decision`, { method: 'POST', body: data });
      onDone(q);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setFields(e.body.fields);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const choice = (active: boolean, tone: 'success' | 'danger' | 'brand') =>
    cn(
      'flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors',
      active ? (tone === 'success' ? 'border-success bg-success-soft text-success' : tone === 'danger' ? 'border-danger bg-danger-soft text-danger' : 'border-brand bg-brand-soft text-brand-strong') : 'border-line text-muted hover:text-ink',
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={preset ? t(preset === 'APPROVED' ? 'titleApproved' : 'titleRejected') : t('title')}
      description={t('description', { number: quote.displayNumber })}
      tone={preset === 'REJECTED' ? 'danger' : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button loading={busy} disabled={!decision || !channel || personMissing || reasonMissing} onClick={submit} variant={decision === 'REJECTED' ? 'danger' : 'primary'}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <QuoteAmountBox quote={quote} label={`${t('total')} · ${quote.displayNumber} · ${quote.customer.name}`} />
        {!preset && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('decision')}</legend>
          <div role="radiogroup" className="grid grid-cols-2 gap-2">
            <button type="button" role="radio" aria-checked={decision === 'APPROVED'} className={choice(decision === 'APPROVED', 'success')} onClick={() => setDecision('APPROVED')}>
              <Check className="size-4" aria-hidden />
              {t('approved')}
            </button>
            <button type="button" role="radio" aria-checked={decision === 'REJECTED'} className={choice(decision === 'REJECTED', 'danger')} onClick={() => setDecision('REJECTED')}>
              <X className="size-4" aria-hidden />
              {t('rejected')}
            </button>
          </div>
        </fieldset>
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('channel')}</legend>
          <div role="radiogroup" className="grid grid-cols-2 gap-2">
            {DECISION_CHANNELS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={channel === c} className={choice(channel === c, 'brand')} onClick={() => setChannel(c)}>
                {tch(c)}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <p className="text-sm font-medium">
            {t('person')}
            {!personRequired && <span className="ms-1 font-normal text-muted">({t('optional')})</span>}
          </p>
          <Field label={personRequired ? t('byName') : `${t('byName')} (${t('optional')})`} error={fields.byName}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!fields.byName || undefined}
                value={byName}
                onChange={(e) => setByName(e.target.value)}
                maxLength={120}
                autoComplete="off"
                placeholder={t('byNamePlaceholder')}
              />
            )}
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{personRequired ? t('byRole') : `${t('byRole')} (${t('optional')})`}</legend>
            <div role="radiogroup" className="grid grid-cols-2 gap-2">
              {DECISION_BY_ROLES.map((r) => (
                <button key={r} type="button" role="radio" aria-checked={byRole === r} className={choice(byRole === r, 'brand')} onClick={() => setByRole(byRole === r ? null : r)}>
                  {trole(r)}
                </button>
              ))}
            </div>
            {fields.byRole && (
              <p className="mt-1 text-[0.8125rem] text-danger" role="alert">
                {t('byRoleRequired')}
              </p>
            )}
          </fieldset>
          <Field label={t('phone')} hint={t('phoneHint')} error={fields.phone}>
            {(id, d) => (
              <Input id={id} aria-describedby={d} type="tel" inputMode="tel" dir="ltr" className="text-start rtl:text-end" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
            )}
          </Field>
          {personMissing && <p className="text-[0.8125rem] text-muted">{t('personRequired')}</p>}
        </div>
        <Field label={reasonRequired ? t('rejectReason') : t('note')} hint={reasonRequired ? t('rejectReasonHint') : undefined}>
          {(id, d) => <Textarea id={id} aria-describedby={d} aria-required={reasonRequired || undefined} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('document')}</span>
          <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 text-sm text-muted hover:bg-canvas focus-within:ring-3 focus-within:ring-brand/15">
            <Paperclip className="size-4" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file ? file.name : t('documentHint')}</span>
            <input type="file" accept="image/*,application/pdf" className="sr-only" aria-label={t('document')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        </div>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** Tek alanlı küçük işlem pencereleri (süre uzatma, iptal, sözleşmeye dönüştürme). */
export function SimpleDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  kind,
  initial,
  confirmLabel,
  danger,
  onSubmit,
  hint,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  label: string;
  kind: 'days' | 'reason' | 'date';
  initial?: string;
  confirmLabel: string;
  danger?: boolean;
  hint?: string;
  onSubmit: (value: string) => Promise<void>;
}) {
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [value, setValue] = useState(initial ?? (kind === 'date' ? todayIso() : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = kind === 'days' ? /^\d{1,3}$/.test(value) && Number(value) >= 1 && Number(value) <= 365 : kind === 'reason' ? value.trim().length >= 3 : /^\d{4}-\d{2}-\d{2}$/.test(value);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      // Ar-Ge tur 7: tehlikeli işlem (teklif iptali, sözleşmeden çıkarma) ortak onay kalıbıyla aynı görünür: uyarı ikonu, kırmızı.
      icon={danger ? <TriangleAlert /> : undefined}
      tone={danger ? 'danger' : 'brand'}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={!valid}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onSubmit(value.trim());
                onOpenChange(false);
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={label} hint={hint}>
          {(id, d) =>
            kind === 'reason' ? (
              <Textarea id={id} aria-describedby={d} rows={2} value={value} onChange={(e) => setValue(e.target.value)} />
            ) : (
              <Input
                id={id}
                aria-describedby={d}
                type={kind === 'date' ? 'date' : 'text'}
                inputMode={kind === 'days' ? 'numeric' : undefined}
                value={value}
                onChange={(e) => setValue(kind === 'days' ? e.target.value.replace(/\D/g, '').slice(0, 3) : e.target.value)}
                dir="ltr"
                className="text-start rtl:text-end"
              />
            )
          }
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

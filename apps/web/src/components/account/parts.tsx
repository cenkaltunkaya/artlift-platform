'use client';
import { parseDecimalInput, type ChequeStatus, type InvoiceStatus } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Badge } from '@/components/ui/misc';
import { abs, balanceSide, type Money } from '@/lib/account';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useQuoteFormat } from '@/lib/quotes';
import type { Customer, Page } from '@/lib/types';

/** Para gösterimi (mevcut biçimlendirici; rakamlar her dilde Latin). */
export function useMoney() {
  return useQuoteFormat().money;
}

const INVOICE_TONE: Record<InvoiceStatus, 'neutral' | 'brand' | 'success' | 'warning'> = {
  TO_INVOICE: 'warning',
  EXPORTED: 'brand',
  INVOICED: 'success',
  NOT_INVOICED: 'neutral',
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const t = useTranslations('account.invoiceStatus');
  return <Badge tone={INVOICE_TONE[status]}>{t(status)}</Badge>;
}

const CHEQUE_TONE: Record<ChequeStatus, 'neutral' | 'brand' | 'success' | 'danger'> = {
  IN_PORTFOLIO: 'brand',
  DEPOSITED: 'neutral',
  COLLECTED: 'success',
  BOUNCED: 'danger',
};

export function ChequeStatusBadge({ status }: { status: ChequeStatus }) {
  const t = useTranslations('account.chequeStatus');
  return <Badge tone={CHEQUE_TONE[status]}>{t(status)}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: 'ACTIVE' | 'REVERSED' }) {
  const t = useTranslations('account');
  return status === 'REVERSED' ? <Badge tone="danger">{t('reversedBadge')}</Badge> : null;
}

/** Bakiye: tutar + "borçlu / alacaklı" (renk tek başına anlam taşımasın diye metinle). */
export function BalanceText({ value, className, size = 'md' }: { value: Money; className?: string; size?: 'md' | 'lg' }) {
  const t = useTranslations('account.side');
  const money = useMoney();
  const side = balanceSide(value);
  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-1.5 tabular-nums', className)}>
      <span className={cn('font-semibold', size === 'lg' && 'text-2xl', side === 'debit' && 'text-danger', side === 'credit' && 'text-success')}>{money(abs(value))}</span>
      {side !== 'zero' && <span className="text-xs font-medium text-muted">{t(side)}</span>}
    </span>
  );
}

/** Gerekçe isteyen onay penceresi (ters kayıt, geri alma). Gerekçe en az 3 karakter. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onSubmit,
  danger = true,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  onSubmit: (reason: string) => Promise<void>;
  danger?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('account');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (reason.trim().length < 3) return setError('errors.reason_required');
    setBusy(true);
    setError('');
    try {
      await onSubmit(reason.trim());
      setReason('');
      onOpenChange(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={run}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {children}
        <Field label={t('reason')} required hint={t('reasonMin')} error={error.startsWith('errors.') ? error : undefined}>
          {(id, d) => <Textarea id={id} aria-describedby={d} aria-invalid={!!error} aria-required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {error && !error.startsWith('errors.') && (
          <p role="alert" className="text-[0.8125rem] text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Cari arama ve seçme (liste; büyük dokunma alanları). */
export function CustomerSearch({ onPick, label, excludeIds = [] }: { onPick: (c: { id: string; name: string; code: string | null }) => void; label: string; excludeIds?: string[] }) {
  const tc = useTranslations('common');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const res = useQuery({
    queryKey: ['customers', 'account-pick', query],
    queryFn: () => api<Page<Customer>>(`/customers?limit=12${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    staleTime: 15_000,
  });
  const items = (res.data?.items ?? []).filter((c) => c.status === 'ACTIVE' && !excludeIds.includes(c.id));
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={label} placeholder={label} className="ps-9" autoFocus />
      </div>
      <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {items.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick({ id: c.id, name: c.name, code: c.code })} className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-start hover:bg-canvas">
              <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
              {c.code && <span className="font-mono text-xs text-muted">{c.code}</span>}
            </button>
          </li>
        ))}
        {!res.isLoading && items.length === 0 && <li className="px-3 py-3 text-sm text-muted">{tc('none')}</li>}
      </ul>
    </div>
  );
}

/**
 * Yazılan tutarın sistemce nasıl anlaşıldığını Türkçe yazımla gösterir: "1234.5" -> "1.234,50", "1.500" -> "1.500,00".
 * Anlaşılmayan ya da kuruştan fazla haneli girdi olduğu gibi kalır (hata mesajı ayrıca gösterilir). Kayan nokta yok.
 */
export function prettyAmount(input: string): string {
  const n = parseDecimalInput(input);
  if (n === null) return input;
  const [int = '0', frac = ''] = n.split('.');
  if (frac.length > 2) return input;
  const grouped = (int.replace(/^0+(?=\d)/, '') || '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${grouped},${frac.padEnd(2, '0')}`;
}

/**
 * Para alanı: telefonda ondalık klavye. `formatOnBlur` verilirse alandan çıkınca tutar "1.234,50" biçimine çevrilir
 * (24.12.2026 denetim, ekran-masaustu-para-12): noktanın binlik mi kuruş mu sayıldığı kaydetmeden görünür.
 */
export function MoneyInput({ formatOnBlur, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { formatOnBlur?: (next: string) => void; ref?: React.Ref<HTMLInputElement> }) {
  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      dir="ltr"
      {...props}
      onBlur={(e) => {
        props.onBlur?.(e);
        if (!formatOnBlur) return;
        const next = prettyAmount(e.target.value);
        if (next !== e.target.value) formatOnBlur(next);
      }}
      className={cn('text-end tabular-nums', props.className)}
    />
  );
}

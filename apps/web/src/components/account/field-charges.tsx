'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MoneyInput, useMoney } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import type { FieldChargePage, FieldChargeRow } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { normDecimal } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/**
 * Denetim 24.12.2026 (urun-01): sahada teklifsiz kullanılan parça ve sözleşme dışı arıza servisi. Borç kendiliğinden
 * yazılmaz; ofis kalem kalem fiyat girip "Borç yaz" der ya da gerekçeyle "Ücretsiz" kapatır.
 */
export function FieldCharges() {
  const t = useTranslations('account.pending');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const d = useDate();
  const money = useMoney();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['account', 'field-charges', 'PENDING'], queryFn: () => api<FieldChargePage>('/account/field-charges') });
  const [open, setOpen] = useState<{ r: FieldChargeRow; mode: 'charge' | 'waive' } | null>(null);
  const [prices, setPrices] = useState<string[]>([]);
  const [vat, setVat] = useState('20');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const start = (r: FieldChargeRow, mode: 'charge' | 'waive') => {
    setPrices(r.lines.map((l) => (l.suggestedPrice ? String(Number(l.suggestedPrice)) : '')));
    setVat(String(Number(r.lines.find((l) => l.suggestedVatRate)?.suggestedVatRate ?? '20')));
    setNote('');
    setErrors({});
    setOpen({ r, mode });
  };
  const net = open ? open.r.lines.reduce((a, l, i) => a + (Number(normDecimal(prices[i] ?? '') ?? 0) || 0) * l.quantity, 0) : 0;
  const save = async () => {
    if (!open) return;
    setBusy(true);
    setErrors({});
    try {
      if (open.mode === 'charge') await post(`/account/field-charges/${open.r.id}/charge`, { prices: prices.map((p) => normDecimal(p || '0') ?? '0'), vatRate: normDecimal(vat) ?? '20', note });
      else await post(`/account/field-charges/${open.r.id}/waive`, { note });
      toast.success(open.mode === 'charge' ? t('fcCharged') : t('fcWaived'));
      void qc.invalidateQueries({ queryKey: ['account'] });
      setOpen(null);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <Skeleton className="m-4 h-32" />;
  return (
    <>
      <div className="border-b border-line p-3">
        <Alert tone="brand">{t('fcIntro')}</Alert>
      </div>
      {!q.data?.rows.length ? (
        <EmptyState icon={<ReceiptText />} title={t('fcNone')} />
      ) : (
        <ul className="divide-y divide-line" data-testid="field-charges">
          {q.data.rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.customer.name}</span>
                  <Badge>{r.refType === 'FAULT' ? t('fcFault') : t('fcMaintenance')}</Badge>
                  <Link href={r.refType === 'FAULT' ? `/faults/${r.refId}` : `/maintenance/${r.refId}`} className="font-mono text-xs text-brand hover:underline">
                    {r.refNumber}
                  </Link>
                </span>
                <span className="block text-[0.8125rem] text-muted">
                  {[r.building?.name, r.elevator ? `${r.elevator.name} (${r.elevator.code})` : null, d.date(r.createdAt), r.technician ? t('fcBy', { name: fullName(r.technician) }) : null].filter(Boolean).join(' · ')}
                </span>
                <span className="mt-1 block text-[0.8125rem] break-words">
                  {r.lines.map((l) => (l.kind === 'SERVICE' ? l.name : `${l.name} × ${l.quantity}`)).join(', ')}
                </span>
              </span>
              {can('account.manage') && (
                <span className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => start(r, 'waive')}>
                    {t('fcWaive')}
                  </Button>
                  <Button onClick={() => start(r, 'charge')}>{t('fcCharge')}</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={!!open}
        onOpenChange={(o) => !o && !busy && setOpen(null)}
        title={open ? t(open.mode === 'charge' ? 'fcChargeTitle' : 'fcWaiveTitle', { number: open.r.refNumber }) : ''}
        description={open?.mode === 'charge' ? t('fcChargeText') : t('fcWaiveText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={save} disabled={open?.mode === 'charge' ? net <= 0 : note.trim().length < 3}>
              {open?.mode === 'charge' ? t('fcCharge') : t('fcWaive')}
            </Button>
          </>
        }
      >
        {open?.mode === 'charge' ? (
          <div className="flex flex-col gap-4">
            {open.r.lines.map((l, i) => (
              <Field key={i} label={l.kind === 'SERVICE' ? l.name : `${l.name} (${t('fcQty', { quantity: l.quantity })})`} error={errors[`prices.${i}`]}>
                {(id, dd) => <MoneyInput id={id} aria-describedby={dd} aria-label={t('fcUnitPrice', { name: l.name })} value={prices[i] ?? ''} onChange={(e) => setPrices(prices.map((p, j) => (j === i ? e.target.value : p)))} />}
              </Field>
            ))}
            <Field label={t('fcVat')} error={errors.vatRate}>
              {(id) => <Input id={id} inputMode="decimal" className="w-28" value={vat} onChange={(e) => setVat(e.target.value)} />}
            </Field>
            <p className="text-sm font-semibold tabular-nums">{t('fcNet', { amount: money(net.toFixed(2)) })}</p>
            <Field label={t('fcNote')}>{(id) => <Textarea id={id} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
        ) : (
          <Field label={t('fcReason')} error={errors.note}>
            {(id, dd) => <Textarea id={id} aria-describedby={dd} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        )}
      </Dialog>
    </>
  );
}

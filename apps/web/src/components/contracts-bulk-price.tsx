'use client';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useDay, useQuoteFormat } from '@/lib/quotes';

/** Toplu ücret güncelle (denetim 24.12.2026, backend-para-04): yüzde + geçerlilik tarihi → önizleme → onay. */
export type BulkPriceResult = {
  applied: boolean;
  validFrom: string;
  increasePercent: string;
  contracts: { contractId: string; number: string; customer: { id: string; name: string }; monthlyBefore: string; monthlyAfter: string; elevators: { contractElevatorId: string; name: string; building: string; oldPrice: string; newPrice: string }[] }[];
  skipped: { contractId: string; number: string | null; customer: string | null; reason: string }[];
  totals: { before: string; after: string };
  oldPriceMaintenances: { maintenanceId: string; number: string | null; contractNumber: string; customer: string; elevator: string; building: string; completedOn: string; chargedPrice: string; newPrice: string; difference: string }[];
};

export function BulkPriceDialog({ open, onOpenChange, contractIds, onApplied }: { open: boolean; onOpenChange: (o: boolean) => void; contractIds: string[]; onApplied: () => void }) {
  const t = useTranslations('contracts.bulkPrice');
  const tc = useTranslations('common');
  const f = useQuoteFormat();
  const day = useDay();
  const errorText = useErrorText();
  const [percent, setPercent] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<BulkPriceResult | null>(null);

  useEffect(() => {
    if (open) {
      setPreview(null);
      setError(null);
    }
  }, [open]);

  const pct = normDecimal(percent);
  const ready = pct !== null && Number(pct) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(validFrom);
  const run = async (apply: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<BulkPriceResult>(apply ? '/contracts/bulk-price' : '/contracts/bulk-price/preview', { contractIds, increasePercent: pct, validFrom });
      setPreview(r);
      if (apply) onApplied();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const done = preview?.applied === true;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title')}
      description={t('description', { count: contractIds.length })}
      size="md"
      footer={
        done ? (
          <Button onClick={() => onOpenChange(false)}>{tc('close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={() => (preview ? setPreview(null) : onOpenChange(false))}>
              {preview ? t('back') : tc('cancel')}
            </Button>
            {preview ? (
              <Button loading={busy} disabled={preview.contracts.length === 0} onClick={() => run(true)}>
                {t('apply', { count: preview.contracts.length })}
              </Button>
            ) : (
              <Button loading={busy} disabled={!ready} onClick={() => run(false)}>
                {t('preview')}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {!preview && (
          <>
            <Field label={t('percent')} hint={t('percentHint')}>
              {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="35" dir="ltr" className="text-end" />}
            </Field>
            <Field label={t('validFrom')} hint={t('validFromHint')}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}
            </Field>
            <Alert tone="warning">{t('noApproval')}</Alert>
          </>
        )}
        {preview && (
          <>
            {done && <Alert tone="success">{t('applied', { count: preview.contracts.length, date: day(preview.validFrom) })}</Alert>}
            <p className="font-medium">
              {t('total', { before: f.money(preview.totals.before), after: f.money(preview.totals.after) })}
            </p>
            {preview.contracts.length > 0 && (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {preview.contracts.map((c) => (
                  <li key={c.contractId} className="px-3 py-2.5">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate font-medium">{c.customer.name}</span>
                      <span className="shrink-0 tabular-nums">
                        {f.money(c.monthlyBefore)} → <span className="font-medium">{f.money(c.monthlyAfter)}</span>
                      </span>
                    </span>
                    <span className="block text-xs text-muted">
                      <span className="font-mono">{c.number}</span> · {c.elevators.map((e) => `${e.name}: ${f.money(e.oldPrice)} → ${f.money(e.newPrice)}`).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {preview.skipped.length > 0 && (
              <Alert tone="warning">
                <p className="font-medium">{t('skipped', { count: preview.skipped.length })}</p>
                <ul className="mt-1 list-disc ps-5">
                  {preview.skipped.map((s) => (
                    <li key={s.contractId}>
                      {s.number ?? s.contractId.slice(0, 8)}
                      {s.customer ? ` (${s.customer})` : ''}: {t.has(`skip.${s.reason}`) ? t(`skip.${s.reason}`) : s.reason}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            {preview.oldPriceMaintenances.length > 0 && (
              <Alert tone="warning">
                <p className="font-medium">{t('oldPriceTitle', { count: preview.oldPriceMaintenances.length })}</p>
                <p className="mt-0.5 text-[0.8125rem]">{t('oldPriceHint')}</p>
                <ul className="mt-1 list-disc ps-5">
                  {preview.oldPriceMaintenances.map((m) => (
                    <li key={m.maintenanceId}>
                      {t('oldPriceRow', { number: m.number ?? '—', customer: m.customer, elevator: m.elevator, date: day(m.completedOn), charged: f.money(m.chargedPrice), price: f.money(m.newPrice), diff: f.money(m.difference) })}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

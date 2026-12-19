'use client';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { todayIso, useQuoteFormat, type QuoteDetail } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { depotLabel, type Depot, type DepotDetail } from '@/lib/stock';
import type { Elevator, Page, StaffRef } from '@/lib/types';

/** Carinin (ve teklif binaya bağlıysa o binanın) aktif asansörleri. */
function useCustomerElevators(quote: QuoteDetail, enabled: boolean) {
  return useQuery({
    queryKey: ['elevators', 'of', quote.customer.id, quote.building?.id ?? '', 'quote-next'],
    queryFn: () => api<Page<Elevator>>(`/elevators?customerId=${quote.customer.id}${quote.building ? `&buildingId=${quote.building.id}` : ''}&limit=200`),
    enabled,
  });
}

/**
 * Ar-Ge 19.12.2026: onaylı tamirat/yedek parça teklifinin işi mevcut arıza akışıyla yapılır. Teklife bağlı arıza
 * kaydı açılır ve teknisyene verilir; arıza kapanınca teklif "iş yapıldı" olur ve borç yazılır.
 */
export function ScheduleFaultDialog({ quote, open, onOpenChange, onDone }: { quote: QuoteDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: (q: QuoteDetail, fault: { id: string; number: string }) => void }) {
  const t = useTranslations('quotes.nextStep');
  const tc = useTranslations('common');
  const can = useCan();
  const errorText = useErrorText();
  const canAssign = can('fault.assign');
  const fixed = quote.elevators.length === 1 ? quote.elevators[0]! : null;
  const elevators = useCustomerElevators(quote, open && !fixed);
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: open && canAssign });
  const choices = quote.elevators.length > 1 ? quote.elevators : (elevators.data?.items ?? []);
  const [elevatorId, setElevatorId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = fixed?.id ?? elevatorId;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ quote: QuoteDetail; fault: { id: string; number: string } }>(`/quotes/${quote.id}/schedule-fault`, {
        elevatorId: chosen || null,
        assigneeId: assigneeId || null,
        note: note.trim(),
      });
      onDone(r.quote, r.fault);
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
      onOpenChange={onOpenChange}
      title={t('scheduleTitle')}
      description={t('scheduleText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!chosen} onClick={submit}>
            {t('scheduleConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {fixed ? (
          <p className="text-sm">
            <span className="text-muted">{t('elevator')}: </span>
            {fixed.name} <span className="font-mono text-xs text-muted">{fixed.code}</span>
          </p>
        ) : (
          <Field label={t('elevator')} hint={choices.length === 0 && !elevators.isLoading ? t('noElevator') : undefined}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={elevatorId} onChange={(e) => setElevatorId(e.target.value)}>
                <option value="">{t('chooseElevator')}</option>
                {choices.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.building.name} – {e.name} ({e.code})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {canAssign && (
          <Field label={t('assignee')} hint={t('assigneeHint')}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">{t('pool')}</option>
                {(staff.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label={t('note')} hint={t('noteHint')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Bakım teklifi → sözleşme. Ar-Ge 19.12.2026: aday müşteriye asansör kaydı olmadan gönderilen teklifte kalemler
 * elle yazılmıştır; dönüştürürken her kalem sonradan açılan asansör kaydıyla eşleştirilir.
 */
export function ConvertDialog({
  quote,
  renewal,
  open,
  onOpenChange,
  onDone,
}: {
  quote: QuoteDetail;
  renewal: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (r: { quote: QuoteDetail; contract: { id: string; number: string } }) => void;
}) {
  const t = useTranslations('quotes.detail');
  const tn = useTranslations('quotes.nextStep');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const free = renewal ? [] : quote.lines.filter((l) => !l.elevator);
  const needMap = free.length > 0;
  const elevators = useCustomerElevators(quote, open && needMap);
  const [date, setDate] = useState(todayIso());
  const [map, setMap] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const used = new Set([...quote.lines.map((l) => l.elevator?.id).filter(Boolean), ...Object.values(map).filter(Boolean)]);
  const mappedCount = Object.values(map).filter(Boolean).length;
  const hasElevator = quote.lines.some((l) => l.elevator) || mappedCount > 0;
  const valid = (renewal || /^\d{4}-\d{2}-\d{2}$/.test(date)) && hasElevator;
  const list = elevators.data?.items ?? [];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const lineElevators = Object.entries(map)
        .filter(([, v]) => v)
        .map(([lineId, elevatorId]) => ({ lineId, elevatorId }));
      onDone(await post<{ quote: QuoteDetail; contract: { id: string; number: string } }>(`/quotes/${quote.id}/convert`, renewal ? {} : { startDate: date, lineElevators }));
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
      onOpenChange={onOpenChange}
      size={needMap ? 'md' : 'sm'}
      title={renewal ? t('applyRenewal') : t('convert')}
      description={renewal ? t('applyRenewalText') : t('convertText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!valid} onClick={submit}>
            {renewal ? t('applyRenewal') : t('convertConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!renewal && (
          <Field label={t('startDate')} hint={t('startDateHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="text-start rtl:text-end" />}
          </Field>
        )}
        {needMap && (
          <div className="flex flex-col gap-3">
            <Alert tone="warning">{list.length || elevators.isLoading ? tn('mapText') : tn('mapNoElevator')}</Alert>
            {free.map((l) => (
              <Field key={l.id} label={l.name}>
                {(id) => (
                  <Select id={id} value={map[l.id] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [l.id]: e.target.value }))}>
                    <option value="">{tn('mapSkip')}</option>
                    {list.map((e) => (
                      <option key={e.id} value={e.id} disabled={used.has(e.id) && map[l.id] !== e.id}>
                        {e.building.name} – {e.name} ({e.code})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ))}
          </div>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Yedek parça satışı (Cenk 19.12.2026): onaylı PARTS teklifi müşteriye teslim edildi. Malzemeli kalemler seçilen
 * depodan çıkış hareketiyle düşer ve teklif toplamı cariye borç yazılır (tek işlem; sunucu denetler).
 */
export function DeliverDialog({ quote, open, onOpenChange, onDone }: { quote: QuoteDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: (r: { quote: QuoteDetail; movement: { id: string; number: string } | null; entry: { id: string; number: string } | null }) => void }) {
  const t = useTranslations('quotes.nextStep');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const f = useQuoteFormat();
  const withMaterial = quote.lines.filter((l) => l.materialId);
  // Siparişi verilmiş parça çoğunlukla doğrudan tedarikçiden gelir; değilse depodan.
  const [source, setSource] = useState<'DEPOT' | 'SUPPLIER'>(quote.orderedAt ? 'SUPPLIER' : 'DEPOT');
  useEffect(() => {
    if (open) setSource(quote.orderedAt ? 'SUPPLIER' : 'DEPOT');
  }, [open, quote.orderedAt]);
  const stocked = source === 'DEPOT' ? withMaterial : [];
  const depots = useQuery({ queryKey: ['depots', 'false'], queryFn: () => api<Depot[]>('/depots?archived=false'), enabled: open && stocked.length > 0 });
  const [picked, setPicked] = useState('');
  const depotId = picked || (depots.data?.find((d) => d.isDefault) ?? depots.data?.find((d) => d.type !== 'VEHICLE'))?.id || '';
  const depot = useQuery({ queryKey: ['depot', depotId], queryFn: () => api<DepotDetail>(`/depots/${depotId}`), enabled: open && !!depotId });
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const have = new Map((depot.data?.items ?? []).map((i) => [i.material.id, i.quantity]));
  const short = depot.data ? stocked.filter((l) => (have.get(l.materialId!) ?? 0) < l.quantity) : [];
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && (stocked.length === 0 || !!depotId);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await post(`/quotes/${quote.id}/deliver`, { source, depotId: stocked.length ? depotId : null, entryDate: date, version: quote.version }));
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
      onOpenChange={onOpenChange}
      size="md"
      title={t('deliverTitle')}
      description={withMaterial.length ? t('deliverText') : t('deliverTextNoStock')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!valid} onClick={submit}>
            {t('deliverConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {withMaterial.length > 0 && (
          <div>
            <p id="part-source" className="mb-1.5 text-sm font-medium">
              {t('source')}
            </p>
            <div role="radiogroup" aria-labelledby="part-source" className="grid gap-2 sm:grid-cols-2">
              {(['DEPOT', 'SUPPLIER'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={source === k}
                  onClick={() => setSource(k)}
                  className={
                    source === k
                      ? 'rounded-lg border-2 border-brand bg-brand-soft px-3 py-2 text-start'
                      : 'rounded-lg border-2 border-line px-3 py-2 text-start hover:bg-canvas'
                  }
                >
                  <span className="block text-sm font-medium">{t(`sourceOption.${k}`)}</span>
                  <span className="block text-xs text-muted">{t(`sourceHint.${k}`)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {stocked.length > 0 && (
          <>
            <Field label={t('depot')}>
              {(id) => (
                <Select id={id} value={depotId} onChange={(e) => setPicked(e.target.value)}>
                  {(depots.data ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {depotLabel(d)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="overflow-hidden rounded-lg border border-line">
              <table className="w-full text-sm">
                <thead className="bg-canvas text-start text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{t('deliverMaterial')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('deliverQty')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('deliverInDepot')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line" data-testid="deliver-lines">
                  {stocked.map((l) => {
                    const h = have.get(l.materialId!) ?? 0;
                    const low = !!depot.data && h < l.quantity;
                    return (
                      <tr key={l.id}>
                        <td className="px-3 py-2">{l.name}</td>
                        <td className="px-3 py-2 text-end tabular-nums">{f.qty(l.quantity)}</td>
                        <td className={low ? 'px-3 py-2 text-end font-medium tabular-nums text-danger' : 'px-3 py-2 text-end tabular-nums text-muted'}>{depot.data ? f.qty(h) : '…'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {short.length > 0 && <Alert tone="warning">{t('deliverShort', { count: short.length })}</Alert>}
            {quote.lines.length > stocked.length && <p className="text-[13px] text-muted">{t('deliverFreeLines', { count: quote.lines.length - stocked.length })}</p>}
          </>
        )}
        <Field label={t('deliverDate')} hint={t('deliverDateHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} type="date" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" className="text-start rtl:text-end" />}
        </Field>
        <p className="flex items-baseline justify-between gap-3 rounded-lg bg-canvas px-3 py-2 text-sm">
          <span className="text-muted">{t('deliverDebt', { name: quote.customer.name })}</span>
          <span className="font-semibold tabular-nums">{f.money(quote.totals.grandTotal, quote.currency)}</span>
        </p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

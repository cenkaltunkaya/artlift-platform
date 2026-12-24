'use client';
import { formatDecimalInput, fx, fxAdd, fxMul, fxRound, fxText, moneyInputError, type Fixed } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShoppingCart, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { MaterialSearch, type PickedMaterial } from '@/components/stock/material-search';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { toNumber, useStockFormat, type Depot, type Material, type PurchaseOrder } from '@/lib/stock';
import type { Page } from '@/lib/types';

type Line = PickedMaterial & { quantity: string; unitPrice: string };

/** Kritik listedeki malzemenin tedarikçisi: varsayılan, yoksa son girişin tedarikçisi. */
const supplierOf = (m: Material) => m.defaultSupplier ?? m.lastPurchase?.supplier ?? null;

function NewPurchaseOrder() {
  const t = useTranslations('stock.purchaseOrders.form');
  const te = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const errorText = useErrorText();
  const f = useStockFormat();
  const locale = useLocale();
  const withCost = can('stock.view_cost');
  // Tedarikçi kartından "Yeni sipariş": ad dolu gelir.
  const [supplier, setSupplier] = useState(params.get('supplier') ?? '');
  const [depotId, setDepotId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [pickedGroup, setPickedGroup] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // Sipariş merkeze gelir: yalnız merkez depolar.
  const depots = useQuery({ queryKey: ['depots', 'false'], queryFn: () => api<Depot[]>('/depots?archived=false') });
  const centrals = (depots.data ?? []).filter((d) => d.type === 'CENTRAL');
  useEffect(() => {
    if (!depotId && centrals.length) setDepotId((centrals.find((d) => d.isDefault) ?? centrals[0]!).id);
  }, [depots.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const suppliers = useQuery({ queryKey: ['material-suppliers'], queryFn: () => api<string[]>('/materials/suppliers'), staleTime: 60_000 });

  // Kritik stok listesinden gelindiyse: sipariş önerisi olan malzemeler tedarikçiye göre gruplanır, bir grup seçilir.
  const fromCritical = params.get('from') === 'critical';
  const critical = useQuery({
    queryKey: ['materials', 'po-critical'],
    queryFn: () => api<Page<Material>>('/materials?archived=false&belowCritical=true&limit=200'),
    enabled: fromCritical,
  });
  const groups = useMemo(() => {
    const map = new Map<string, Material[]>();
    for (const m of critical.data?.items ?? []) {
      if (!m.orderQuantity) continue;
      const k = supplierOf(m) ?? '';
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    // Tedarikçisi bilinmeyenler en sonda (önce seçilmesin).
    return [...map.entries()].sort((a, b) => Number(!a[0]) - Number(!b[0]) || b[1].length - a[1].length);
  }, [critical.data]);
  const priceText = (n: number | null | undefined) => (withCost && n != null ? formatDecimalInput(n, locale, 2) : '');
  const pickGroup = (key: string) => {
    const items = groups.find(([k]) => k === key)?.[1] ?? [];
    setPickedGroup(key);
    if (key) setSupplier(key);
    setLines(items.map((m) => ({ id: m.id, code: m.code, name: m.name, unit: m.unit, quantity: formatDecimalInput(m.orderQuantity!, locale, 0), unitPrice: priceText(m.purchasePrice) })));
  };
  useEffect(() => {
    if (fromCritical && groups.length && pickedGroup === null) pickGroup(groups[0]![0]);
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const priceErr = (l: Line) => (withCost && l.unitPrice.trim() ? moneyInputError(l.unitPrice) : null);
  const nets = lines.map((l): Fixed | null => {
    const q = normDecimal(l.quantity);
    const c = normDecimal(l.unitPrice);
    return q && c ? fxRound(fxMul(fx(q), fx(c)), 2) : null;
  });
  const total = withCost && nets.length && nets.every(Boolean) ? nets.reduce<Fixed>((a, n) => fxAdd(a, n!), fx('0')) : null;
  const linesOk = lines.length > 0 && lines.every((l) => toNumber(l.quantity) > 0 && !priceErr(l));
  const ready = linesOk && supplier.trim().length > 0 && !!depotId;

  const submit = async () => {
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      const o = await post<PurchaseOrder>('/stock/purchase-orders', {
        supplier: supplier.trim(),
        depotId,
        expectedDate: expectedDate || null,
        note: note.trim(),
        lines: lines.map((l) => ({
          materialId: l.id,
          quantity: toNumber(l.quantity),
          ...(withCost && normDecimal(l.unitPrice) ? { unitPrice: fxText(fx(normDecimal(l.unitPrice)!), 2) } : {}),
        })),
      });
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['materials'] });
      toast.success(t('saved', { number: o.number }));
      router.replace(`/stock/purchase-orders/${o.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setFieldErrors(e.body.fields);
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const cols = withCost ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem_8rem_8rem_2.75rem]' : 'sm:grid-cols-[minmax(0,1fr)_9.5rem_2.75rem]';

  return (
    <div className="pb-24">
      <BackLink href="/stock/purchase-orders">{t('back')}</BackLink>
      <PageHeader icon={<ShoppingCart />} title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-5">
        {fromCritical && groups.length > 1 && (
          <Card className="p-4 sm:p-5">
            <p className="mb-3 text-sm font-medium">{t('groupsTitle')}</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('groupsTitle')}>
              {groups.map(([k, items]) => (
                <button
                  key={k || '-'}
                  type="button"
                  role="radio"
                  aria-checked={pickedGroup === k}
                  onClick={() => pickGroup(k)}
                  className={cn(
                    'h-10 rounded-full border px-4 text-sm font-medium',
                    pickedGroup === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                  )}
                >
                  {k || t('noSupplier')} · {t('itemCount', { count: items.length })}
                </button>
              ))}
            </div>
            <p className="mt-3 text-[0.8125rem] text-muted">{t('groupsHint')}</p>
          </Card>
        )}

        <Card className="p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('supplier')} error={fieldErrors.supplier}>
              {(id, d) => (
                <>
                  <Input id={id} aria-describedby={d} value={supplier} onChange={(e) => setSupplier(e.target.value)} autoComplete="off" list="po-suppliers" />
                  <datalist id="po-suppliers">
                    {(suppliers.data ?? []).map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </>
              )}
            </Field>
            <Field label={t('depot')} error={fieldErrors.depotId}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={depotId} onChange={(e) => setDepotId(e.target.value)}>
                  {centrals.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('expectedDate')} hint={t('expectedDateHint')} error={fieldErrors.expectedDate}>
              {(id, d) => <Input id={id} aria-describedby={d} type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />}
            </Field>
            <Field label={t('note')} error={fieldErrors.note}>
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title={t('lines')} description={withCost ? t('linesHintCost') : t('linesHint')} />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {lines.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-line">
                <div aria-hidden className={cn('hidden items-center gap-2 border-b border-line bg-canvas/60 px-3 py-2 text-xs font-medium text-muted sm:grid', cols)}>
                  <span>{t('col.material')}</span>
                  <span className="text-end">{t('col.quantity')}</span>
                  {withCost && <span className="text-end">{t('col.unitPrice')}</span>}
                  {withCost && <span className="text-end">{t('col.lineTotal')}</span>}
                  <span />
                </div>
                <ul className="divide-y divide-line">
                  {lines.map((l, i) => {
                    const q = toNumber(l.quantity);
                    return (
                      <li key={l.id} className={cn('flex flex-col gap-2 p-3 sm:grid sm:items-center', cols)}>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{l.name}</p>
                          <p className="text-xs text-muted">{l.code}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 sm:contents">
                          <span className="flex items-center gap-2 sm:justify-end">
                            <Input
                              id={`qty-${l.id}`}
                              aria-label={t('quantityOf', { name: l.name })}
                              inputMode="decimal"
                              value={l.quantity}
                              onChange={(e) => setLine(i, { quantity: e.target.value })}
                              className="h-11 w-24! text-end tabular-nums"
                              aria-invalid={l.quantity !== '' && !(q > 0)}
                              placeholder="0"
                            />
                            <span className="w-12 text-sm text-muted">{f.unit(l.unit)}</span>
                          </span>
                          {withCost && (
                            <Input
                              aria-label={t('unitPriceOf', { name: l.name })}
                              inputMode="decimal"
                              value={l.unitPrice}
                              onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                              className="h-11 w-28! text-end tabular-nums sm:w-full!"
                              placeholder="0,00"
                              aria-invalid={!!priceErr(l)}
                              title={priceErr(l) ? te(priceErr(l)!) : undefined}
                            />
                          )}
                          {withCost && (
                            <span className="text-sm font-medium tabular-nums max-sm:order-1 max-sm:flex-1 max-sm:basis-40 sm:text-end">
                              <span className="me-1 font-normal text-muted sm:hidden">{t('col.lineTotal')}:</span>
                              {nets[i] ? f.money(Number(fxText(nets[i]!, 2))) : <span className="text-muted">—</span>}
                            </span>
                          )}
                          <Button variant="ghost" size="touch" className="max-sm:order-2" aria-label={t('removeLine', { name: l.name })} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {total && (
                  <div className="flex justify-between gap-6 border-t border-line bg-canvas/40 px-3 py-3 text-sm font-semibold sm:justify-end">
                    <span>{t('totalNet')}</span>
                    <span className="tabular-nums">{f.money(Number(fxText(total, 2)))}</span>
                  </div>
                )}
              </div>
            )}
            <MaterialSearch
              label={t('addMaterial')}
              exclude={lines.map((l) => l.id)}
              closeOnPick
              scan
              onPick={(m, full) => {
                setLines((ls) => [...ls, { ...m, quantity: '', unitPrice: priceText(full?.purchasePrice) }]);
                if (full?.defaultSupplier) setSupplier((cur) => (cur.trim() ? cur : full.defaultSupplier!));
                setTimeout(() => document.getElementById(`qty-${m.id}`)?.focus(), 50);
              }}
            />
          </div>
        </Card>

        {error && <Alert>{error}</Alert>}
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 flex flex-col items-center border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] [&>*]:w-full [&>*]:max-w-(--page-w)">
          <div className="flex items-center justify-end gap-3">
            {!ready && <p className="me-auto text-[0.8125rem] text-muted">{!supplier.trim() ? t('needSupplier') : !lines.length ? t('needLines') : t('needQuantity')}</p>}
            <Button size="lg" className="px-6" disabled={!ready} loading={busy} onClick={submit}>
              {t('submit')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function NewPurchaseOrderPage() {
  return (
    <Suspense>
      <NewPurchaseOrder />
    </Suspense>
  );
}

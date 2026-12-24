'use client';
import { formatDecimalInput, moneyInputError, fx, fxAdd, fxPercent, fxRound, fxMul, fxText, type Fixed } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { BackLink } from '@/components/registry/back-link';
import { MaterialSearch, type PickedMaterial } from '@/components/stock/material-search';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { depotOption, toNumber, useStockFormat, type Depot, type DepotDetail, type MaterialDetail, type Movement, type PurchaseOrderDetail } from '@/lib/stock';

type Kind = 'IN' | 'OUT' | 'TRANSFER';
const KINDS: { k: Kind; icon: typeof ArrowDownToLine }[] = [
  { k: 'IN', icon: ArrowDownToLine },
  { k: 'OUT', icon: ArrowUpFromLine },
  { k: 'TRANSFER', icon: ArrowLeftRight },
];
type Line = PickedMaterial & { quantity: string; unitCost: string; vatRate: number | null; /** Karttaki alış fiyatı (formdaki biçimiyle); değişti mi diye karşılaştırılır. */ cardCost?: string };

/** Satır tutarı (KDV hariç): miktar × birim fiyat, kuruşa yuvarlı. Eksik/hatalıysa null. */
function lineNet(l: Line): Fixed | null {
  const q = normDecimal(l.quantity);
  const c = normDecimal(l.unitCost);
  if (!q || !c) return null;
  return fxRound(fxMul(fx(q), fx(c)), 2);
}

function NewMovement() {
  const t = useTranslations('stock.newMovement');
  const ts = useTranslations('stock');
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const errorText = useErrorText();
  const te = useTranslations();
  const f = useStockFormat();
  const locale = useLocale();
  const withCost = can('stock.view_cost');
  const initialKind = (['IN', 'OUT', 'TRANSFER'] as const).find((k) => k === params.get('type')) ?? 'IN';
  const [kind, setKind] = useState<Kind>(initialKind);
  const [source, setSource] = useState(params.get('source') ?? '');
  const [target, setTarget] = useState(params.get('target') ?? '');
  const [supplier, setSupplier] = useState('');
  const [documentNo, setDocumentNo] = useState('');
  const [reason, setReason] = useState('');
  const [updateCard, setUpdateCard] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<{ text: string; code?: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const depots = useQuery({ queryKey: ['depots', 'false'], queryFn: () => api<Depot[]>('/depots?archived=false') });
  // Tedarikçi adı serbest yazı; daha önce yazılanlar önerilir ki aynı firma farklı yazılmasın.
  const suppliers = useQuery({ queryKey: ['material-suppliers'], queryFn: () => api<string[]>('/materials/suppliers'), staleTime: 60_000, enabled: kind === 'IN' });
  /** Girişte tedarikçi boşsa ilk eklenen malzemenin varsayılan tedarikçisi yazılır. */
  const suggestSupplier = (name: string | null | undefined) => {
    if (kind === 'IN' && name) setSupplier((cur) => (cur.trim() ? cur : name));
  };
  const def = depots.data?.find((d) => d.isDefault) ?? depots.data?.[0];
  const transferTarget = (src: string) => (def && src !== def.id ? def.id : '');
  // Varsayılan merkez depo ön seçili gelir (en kısa yol).
  useEffect(() => {
    if (!def) return;
    const src = source || def.id;
    if (!source) setSource(src);
    // Transferde hedef: araçtan çıkıyorsa merkez depo; merkezden çıkıyorsa BOŞ gelir ki yanlış araca gitmesin.
    if (!target) setTarget(initialKind === 'TRANSFER' ? transferTarget(src) : def.id);
  }, [def]); // eslint-disable-line react-hooks/exhaustive-deps

  // Malzeme sayfasından gelindiyse ilk satır hazır.
  const preMaterial = params.get('material');
  const pre = useQuery({ queryKey: ['material', preMaterial], queryFn: () => api<MaterialDetail>(`/materials/${preMaterial}`), enabled: !!preMaterial });
  useEffect(() => {
    if (pre.data && !lines.length) {
      setLines([{ id: pre.data.id, code: pre.data.code, name: pre.data.name, unit: pre.data.unit, quantity: '', unitCost: costOf(pre.data.purchasePrice), cardCost: costOf(pre.data.purchasePrice), vatRate: pre.data.vatRate }]);
      suggestSupplier(pre.data.defaultSupplier);
    }
  }, [pre.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Araç sayfasından "Eksikleri tamamla": satırlar aracın eksik miktarlarıyla dolu gelir.
  const fillMissing = params.get('fill') === 'missing' && initialKind === 'TRANSFER' && !!params.get('target');
  const fillDepot = useQuery({ queryKey: ['depot', params.get('target')], queryFn: () => api<DepotDetail>(`/depots/${params.get('target')}`), enabled: fillMissing });
  useEffect(() => {
    if (!fillDepot.data || lines.length) return;
    const missing = fillDepot.data.items.filter((i) => (i.missing ?? 0) > 0);
    if (!missing.length) return;
    setLines(missing.map((i) => ({ id: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, quantity: String(i.missing).replace('.', locale === 'tr' ? ',' : '.'), unitCost: '', vatRate: null })));
    if (!reason) setReason(t('fillReason'));
  }, [fillDepot.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Satın alma siparişinden "Teslim al": satırlar kalan miktarlarla, tedarikçi ve depo siparişten dolu gelir.
  const poId = params.get('po');
  const po = useQuery({ queryKey: ['purchase-order', poId], queryFn: () => api<PurchaseOrderDetail>(`/stock/purchase-orders/${poId}`), enabled: !!poId });
  useEffect(() => {
    if (!po.data || lines.length) return;
    setKind('IN');
    setTarget(po.data.depot.id);
    setSupplier(po.data.supplier);
    setLines(
      po.data.lines
        .filter((l) => l.remainingQuantity > 0)
        .map((l) => ({
          id: l.material.id,
          code: l.material.code,
          name: l.material.name,
          unit: l.material.unit,
          quantity: formatDecimalInput(l.remainingQuantity, locale, 0),
          unitCost: withCost && l.unitPrice != null ? formatDecimalInput(Number(l.unitPrice), locale, 2) : '',
          vatRate: l.vatRate,
        })),
    );
  }, [po.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const receiving = kind === 'IN' && po.data && po.data.status !== 'CLOSED' && po.data.status !== 'CANCELLED' ? po.data : null;

  const usesSource = kind !== 'IN';
  const usesTarget = kind !== 'OUT';
  const sourceDepot = useQuery({ queryKey: ['depot', source], queryFn: () => api<DepotDetail>(`/depots/${source}`), enabled: usesSource && !!source });
  const available = (id: string) => (usesSource && sourceDepot.data ? (sourceDepot.data.items.find((i) => i.material.id === id)?.quantity ?? 0) : null);

  /** Girişte birim fiyat malzemenin kayıtlı alış fiyatıyla dolu gelir (faturaya göre değiştirilebilir). */
  const costOf = (n: number | null | undefined) => (kind === 'IN' && withCost && n !== null && n !== undefined ? formatDecimalInput(n, locale, 2) : '');
  const nets = lines.map(lineNet);
  const showMoney = kind === 'IN' && withCost;
  const totals = showMoney
    ? lines.reduce(
        (acc, l, i) => {
          const n = nets[i];
          if (!n) return acc;
          const vat = fxRound(fxPercent(n, fx(String(l.vatRate ?? 0))), 2);
          return { net: fxAdd(acc.net, n), vat: fxAdd(acc.vat, vat) };
        },
        { net: fx('0'), vat: fx('0') },
      )
    : null;
  const money = (v: Fixed) => f.money(Number(fxText(v, 2)));
  const focusQty = (id: string) => setTimeout(() => document.getElementById(`qty-${id}`)?.focus(), 50);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const sameDepot = kind === 'TRANSFER' && source && source === target;
  // Birim fiyatta kuruştan fazla hane kabul edilmez (sessizce yuvarlanmaz; para kuralı).
  const costErr = (l: Line) => (kind === 'IN' && withCost && l.unitCost.trim() ? moneyInputError(l.unitCost) : null);
  // 24.12.2026 denetim (ekran-masaustu-para-08): karttaki dolu fiyattan farklı girilen satırlar.
  const changedCosts = showMoney ? lines.filter((l) => l.cardCost && normDecimal(l.unitCost) && !costErr(l) && Number(normDecimal(l.unitCost)) !== Number(normDecimal(l.cardCost))).length : 0;
  const linesOk = lines.length > 0 && lines.every((l) => toNumber(l.quantity) > 0 && !costErr(l));
  const ready = linesOk && !sameDepot && (!usesSource || source) && (!usesTarget || target) && (kind !== 'OUT' || reason.trim().length >= 3);

  const { confirm, dialog } = useConfirm();
  // Siparişi aşan girişte sunucu 409 döner; satırlar gösterilip açık onay alınır (denetim 24.12.2026, backend-para-18).
  const submit = async (confirmOverReceipt = false) => {
    setError(null);
    setFieldErrors({});
    setBusy(true);
    const ls = lines.map((l) => ({
      materialId: l.id,
      quantity: toNumber(l.quantity),
      // Para 2 haneye yuvarlanmış makine metni olarak gider ("1500.00"); sunucu yeniden yorumlamaz.
      ...(kind === 'IN' && withCost && normDecimal(l.unitCost) ? { unitCost: fxText(fx(normDecimal(l.unitCost)!), 2) } : {}),
    }));
    const body =
      kind === 'IN'
        ? { type: kind, targetDepotId: target, supplier: supplier.trim() || null, documentNo: documentNo.trim() || null, reason: reason.trim(), lines: ls, ...(changedCosts > 0 && updateCard ? { updatePurchasePrices: true } : {}), ...(receiving ? { purchaseOrderId: receiving.id, ...(confirmOverReceipt ? { confirmOverReceipt: true } : {}) } : {}) }
        : kind === 'OUT'
          ? { type: kind, sourceDepotId: source, reason: reason.trim(), lines: ls }
          : { type: kind, sourceDepotId: source, targetDepotId: target, reason: reason.trim(), lines: ls };
    try {
      const m = await post<Movement>('/stock/movements', body);
      void qc.invalidateQueries({ queryKey: ['materials'] });
      void qc.invalidateQueries({ queryKey: ['material'] });
      void qc.invalidateQueries({ queryKey: ['depots'] });
      void qc.invalidateQueries({ queryKey: ['depot'] });
      void qc.invalidateQueries({ queryKey: ['stock-movements'] });
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      void qc.invalidateQueries({ queryKey: ['purchase-order'] });
      toast.success(t('saved', { number: m.number }));
      router.replace(`/stock/movements/${m.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setFieldErrors(e.body.fields);
      else if (!confirmOverReceipt && e instanceof ApiError && e.body.code === 'PURCHASE_ORDER_OVER_RECEIPT') {
        const meta = (e.body.meta ?? {}) as { purchaseOrder?: string; items?: { materialId: string; name: string; quantity: number; ordered: number | null; received: number; over: number }[] };
        confirm({
          title: t('overTitle', { number: meta.purchaseOrder ?? '' }),
          description: (
            <span className="flex flex-col gap-2">
              <span>{t('overIntro')}</span>
              {(meta.items ?? []).map((i) => (
                <span key={i.materialId} className="font-medium text-ink">
                  {i.ordered === null ? t('overNotOrdered', { name: i.name, quantity: i.quantity }) : t('overMore', { name: i.name, over: i.over, ordered: i.ordered, received: i.received, quantity: i.quantity })}
                </span>
              ))}
            </span>
          ),
          confirmLabel: t('overConfirm'),
          danger: true,
          run: () => submit(true),
        });
      } else setError({ text: errorText(e), code: e instanceof ApiError ? (e.body.meta?.code as string | undefined) : undefined });
    } finally {
      setBusy(false);
    }
  };

  const depotSelect = (label: string, value: string, onChange: (v: string) => void, err?: string) => (
    <Field label={label} error={err}>
      {(id, d) => (
        <Select id={id} aria-describedby={d} aria-invalid={!!err} value={value} onChange={(e) => onChange(e.target.value)}>
          {!value && (
            <option value="" disabled>
              {t('pickDepot')}
            </option>
          )}
          {(depots.data ?? []).map((dp) => (
            <option key={dp.id} value={dp.id}>
              {depotOption(dp)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <div className="pb-24">
      <BackLink href="/stock/movements">{t('back')}</BackLink>
      <PageHeader icon={<ArrowLeftRight />} title={t('title')} />
      <div className="flex flex-col gap-5">
        <div role="tablist" aria-label={t('type')} className="grid grid-cols-3 gap-2">
          {KINDS.map(({ k, icon: Icon }) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => {
                setKind(k);
                setError(null);
                // Transfere geçince hedef kaynakla aynıysa başka bir depo önerilir.
                if (k === 'TRANSFER' && target === source) setTarget(transferTarget(source));
                if (k === 'IN' && def && !target) setTarget(def.id);
              }}
              className={cn(
                'flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border text-sm font-medium transition-colors sm:flex-row sm:gap-2',
                kind === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Icon className="size-5" aria-hidden />
              {ts(`movementType.${k}`)}
            </button>
          ))}
        </div>
        <p className="-mt-2 text-sm text-muted">{t(`hint.${kind}`)}</p>
        {receiving && (
          <Alert tone="brand">
            {t('receivingOrder', { number: receiving.number, supplier: receiving.supplier })}
          </Alert>
        )}

        <Card className="p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {usesSource && depotSelect(t('source'), source, setSource, fieldErrors.sourceDepotId)}
            {usesTarget && depotSelect(kind === 'IN' ? t('intoDepot') : t('target'), target, setTarget, sameDepot ? 'errors.same_depot' : fieldErrors.targetDepotId)}
            {kind === 'IN' && (
              <>
                <Field label={t('supplier')} error={fieldErrors.supplier}>
                  {(id, d) => (
                    <>
                      <Input id={id} aria-describedby={d} value={supplier} onChange={(e) => setSupplier(e.target.value)} autoComplete="off" list="stock-suppliers" />
                      <datalist id="stock-suppliers">
                        {(suppliers.data ?? []).map((n) => (
                          <option key={n} value={n} />
                        ))}
                      </datalist>
                    </>
                  )}
                </Field>
                <Field label={t('documentNo')} error={fieldErrors.documentNo}>
                  {(id, d) => <Input id={id} aria-describedby={d} value={documentNo} onChange={(e) => setDocumentNo(e.target.value)} autoComplete="off" dir="ltr" className="text-start rtl:text-end" />}
                </Field>
              </>
            )}
            <Field label={kind === 'OUT' ? t('reasonRequired') : t('reason')} error={fieldErrors.reason} className="sm:col-span-2" hint={kind === 'OUT' ? t('reasonHint') : undefined}>
              {(id, d) => (
                <div className="flex flex-col gap-2">
                  {kind === 'OUT' && (
                    <div className="flex flex-wrap gap-2">
                      {(['scrap', 'return', 'lost'] as const).map((r) => (
                        <button key={r} type="button" onClick={() => setReason(t(`reasons.${r}`))} className="h-9 rounded-full border border-line px-3 text-sm hover:bg-canvas">
                          {t(`reasons.${r}`)}
                        </button>
                      ))}
                    </div>
                  )}
                  <Textarea id={id} aria-describedby={d} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              )}
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader title={t('lines')} description={t('linesHint')} />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {lines.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-line">
              {/* Sütun başlıkları (bilgisayarda): faturayla satır satır karşılaştırılabilsin. */}
              <div aria-hidden className={cn('hidden items-center gap-2 border-b border-line bg-canvas/60 px-3 py-2 text-xs font-medium text-muted sm:grid', showMoney ? 'grid-cols-[minmax(0,1fr)_9.5rem_8rem_8rem_2.75rem]' : 'grid-cols-[minmax(0,1fr)_9.5rem_2.75rem]')}>
                <span>{t('col.material')}</span>
                <span className="text-end">{t('col.quantity')}</span>
                {showMoney && <span className="text-end">{t('col.unitCost')}</span>}
                {showMoney && <span className="text-end">{t('col.lineTotal')}</span>}
                <span />
              </div>
              <ul className="divide-y divide-line">
                {lines.map((l, i) => {
                  const avail = available(l.id);
                  const q = toNumber(l.quantity);
                  const short = avail !== null && q > avail;
                  const flagged = error?.code && error.code === l.code;
                  return (
                    <li
                      key={l.id}
                      className={cn(
                        'flex flex-col gap-2 p-3 sm:grid sm:items-center',
                        showMoney ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem_8rem_8rem_2.75rem]' : 'sm:grid-cols-[minmax(0,1fr)_9.5rem_2.75rem]',
                        (short || flagged) && 'bg-danger-soft/50',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{l.name}</p>
                        <p className="text-xs text-muted">
                          {l.code}
                          {avail !== null && (
                            <span className={cn('ms-2', short && 'font-medium text-danger')}>{t('available', { qty: f.qtyUnit(avail, l.unit) })}</span>
                          )}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:contents">
                        <span className="flex items-center gap-2 sm:justify-end">
                          <Input
                            id={`qty-${l.id}`}
                            name={`quantity-${l.id}`}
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
                        {showMoney && (
                          <Input id={`cost-${l.id}`} name={`unitCost-${l.id}`} aria-label={t('unitCostOf', { name: l.name })} inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} className="h-11 w-28! text-end tabular-nums sm:w-full!" placeholder="0,00" aria-invalid={!!costErr(l)} title={costErr(l) ? te(costErr(l)!) : undefined} />
                        )}
                        {showMoney && (
                          <span className="text-sm font-medium tabular-nums max-sm:order-1 max-sm:flex-1 max-sm:basis-40 sm:text-end" data-testid="line-total">
                            <span className="me-1 font-normal text-muted sm:hidden">{t('col.lineTotal')}:</span>
                            {nets[i] ? money(nets[i]!) : <span className="text-muted">—</span>}
                          </span>
                        )}
                        <Button variant="ghost" className="h-11 max-sm:order-2" aria-label={t('removeLine', { name: l.name })} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {changedCosts > 0 && (
                <div data-testid="update-card-price" className="border-t border-line bg-warning-soft/40 px-3 py-2.5">
                  <Checkbox label={t('updateCardPrice', { count: changedCosts })} checked={updateCard} onChange={(e) => setUpdateCard(e.target.checked)} />
                  <p className="ms-7 mt-0.5 text-[0.8125rem] text-muted">{updateCard ? t('updateCardPriceOn') : t('updateCardPriceOff')}</p>
                </div>
              )}
              {totals && (
                <dl data-testid="movement-totals" className="flex flex-col gap-1 border-t border-line bg-canvas/40 px-3 py-3 text-sm sm:items-end">
                  <div className="flex justify-between gap-6 sm:w-72">
                    <dt className="text-muted">{t('totalNet')}</dt>
                    <dd className="tabular-nums">{money(totals.net)}</dd>
                  </div>
                  <div className="flex justify-between gap-6 sm:w-72">
                    <dt className="text-muted">{t('totalVat')}</dt>
                    <dd className="tabular-nums">{money(totals.vat)}</dd>
                  </div>
                  <div className="flex justify-between gap-6 border-t border-line pt-1.5 font-semibold sm:w-72">
                    <dt>{t('totalGross')}</dt>
                    <dd className="tabular-nums">{money(fxAdd(totals.net, totals.vat))}</dd>
                  </div>
                </dl>
              )}
              </div>
            )}
            <MaterialSearch
              label={t('addMaterial')}
              exclude={lines.map((l) => l.id)}
              closeOnPick
              scan
              onScanExisting={focusQty}
              hint={usesSource ? (m) => t('available', { qty: f.qtyUnit(available(m.id), m.unit) }) : undefined}
              onPick={(m, full) => {
                setLines((ls) => [...ls, { ...m, quantity: '', unitCost: costOf(full?.purchasePrice), cardCost: costOf(full?.purchasePrice), vatRate: full?.vatRate ?? null }]);
                suggestSupplier(full?.defaultSupplier);
                focusQty(m.id);
              }}
            />
          </div>
        </Card>

        {error && <Alert>{error.text}</Alert>}
        {dialog}
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
          <div className="flex items-center justify-end gap-3">
            {!ready && <p className="me-auto text-[0.8125rem] text-muted">{!lines.length ? t('needLines') : lines.some(costErr) ? te(lines.map(costErr).find(Boolean)!) : kind === 'OUT' && reason.trim().length < 3 ? t('needReason') : usesTarget && !target ? t('needTarget') : t('needQuantity')}</p>}
            <Button className="h-12 px-6 text-base" disabled={!ready} loading={busy} onClick={() => void submit()}>
              {t(`submit.${kind}`)}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function NewMovementPage() {
  return (
    <Suspense>
      <NewMovement />
    </Suspense>
  );
}

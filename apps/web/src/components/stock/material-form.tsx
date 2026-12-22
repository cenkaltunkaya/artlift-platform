'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccordionChevron } from '@/components/ui/misc';
import { useWideScreen } from '@/components/ui/accordion';
import { zodResolver } from '@hookform/resolvers/zod';
import { createMaterialSchema, CURRENCIES, formatDecimalInput, MATERIAL_RECEIPT_NAME_MAX, STOCK_UNITS } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Material } from '@/lib/stock';

export type MaterialFormValues = z.input<typeof createMaterialSchema>;
export type MaterialFormOutput = z.output<typeof createMaterialSchema>;

export const emptyMaterial: MaterialFormValues = {
  code: '',
  name: '',
  category: '',
  unit: 'PIECE',
  brand: '',
  model: '',
  barcode: '',
  criticalLevel: '',
  note: '',
  purchasePrice: '',
  salePrice: '',
  vatRate: '20',
  currency: 'TRY',
  accountingCode: '',
  receiptName: '',
  warrantyYears: '',
  defaultSupplier: '',
  shelfLocation: '',
  reorderQuantity: '',
  showInField: false,
};

/** Kayıtlı sayıyı forma kullanıcının yazacağı biçimde koyar (Türkçe: "1.500,00"). */
const num = (n: number | null | undefined, locale: string, places = 0) => formatDecimalInput(n, locale, places);

export function materialToForm(m: Material, locale: string): MaterialFormValues {
  return {
    code: m.code,
    name: m.name,
    category: m.category ?? '',
    unit: m.unit,
    brand: m.brand ?? '',
    model: m.model ?? '',
    barcode: m.barcode ?? '',
    criticalLevel: num(m.criticalLevel, locale),
    note: m.note ?? '',
    purchasePrice: num(m.purchasePrice, locale, 2),
    salePrice: num(m.salePrice, locale, 2),
    vatRate: num(m.vatRate, locale),
    currency: m.currency,
    accountingCode: m.accountingCode ?? '',
    receiptName: m.receiptName ?? '',
    warrantyYears: m.warrantyYears === null ? '' : String(m.warrantyYears),
    defaultSupplier: m.defaultSupplier ?? '',
    shelfLocation: m.shelfLocation ?? '',
    reorderQuantity: num(m.reorderQuantity, locale),
    showInField: m.showInField,
  };
}

/** Malzeme kartı. Yalnızca ad zorunlu; kod boşsa sunucu MZ-0001 biçiminde verir. Alış fiyatı yalnızca stock.view_cost. */
export function MaterialForm({
  isNew,
  defaultValues,
  onSubmit,
  submitLabel,
  disabled,
  onSaveAndNew,
}: {
  isNew?: boolean;
  defaultValues: MaterialFormValues;
  onSubmit: (v: MaterialFormOutput) => Promise<void>;
  submitLabel: string;
  disabled?: boolean;
  /**
   * Verilirse "Kaydet ve yenisini ekle" düğmesi çıkar: kaydeder, formu boşaltır; kategori, birim, KDV, para birimi ve
   * "sahada göster" bir önceki kayıttan kalır (10 malzemeyi art arda girmek için).
   */
  onSaveAndNew?: (v: MaterialFormOutput) => Promise<void>;
}) {
  const t = useTranslations('stock.materialForm');
  const tu = useTranslations('stock.unit');
  const can = useCan();
  const withCost = can('stock.view_cost');
  const form = useForm<MaterialFormValues, unknown, MaterialFormOutput>({ resolver: zodResolver(createMaterialSchema), defaultValues });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const categories = useQuery({ queryKey: ['material-categories'], queryFn: () => api<string[]>('/materials/categories'), staleTime: 60_000, enabled: !disabled });

  const again = useRef(false);
  const submit = form.handleSubmit(async (v) => {
    try {
      const body = { ...v };
      if (!withCost) delete body.purchasePrice;
      if (again.current && onSaveAndNew) {
        await onSaveAndNew(body);
        const keep = form.getValues();
        form.reset({ ...defaultValues, category: keep.category, unit: keep.unit, vatRate: keep.vatRate, currency: keep.currency, showInField: keep.showInField });
        // Kaydet düğmesi yeniden etkinleşip odak kaybolmasın diye bir sonraki turda odaklanır.
        setTimeout(() => form.setFocus('name'), 0);
        return;
      }
      await onSubmit(body);
      form.reset(form.getValues());
    } catch (err) {
      apply(err);
    } finally {
      again.current = false;
    }
  });

  type K = keyof MaterialFormValues;
  // Seyrek doldurulan alanlar açılır-kapanır bölümlerde kapalı gelir (kullanıcı denemesi: form kısa kalsın).
  // Düzenlemede dolu alan varsa ya da bu alanlarda hata çıkarsa açık gelir.
  const EXTRA = ['brand', 'model', 'barcode', 'accountingCode', 'receiptName', 'warrantyYears'] as const;
  const PURCHASE = ['defaultSupplier', 'shelfLocation', 'reorderQuantity'] as const;
  const filled = (k: K) => String(form.watch(k) ?? '').trim() !== '';
  const summary = (keys: readonly K[]) =>
    keys
      .filter(filled)
      .map((k) => `${t(k)}: ${String(form.watch(k))}`)
      .join(' · ');
  const startsOpen = (keys: readonly K[]) => keys.some((k) => String(defaultValues[k] ?? '').trim() !== '');
  const [extraOpen, setExtraOpen] = useState(() => startsOpen(EXTRA));
  const [purchaseOpen, setPurchaseOpen] = useState(() => startsOpen(PURCHASE));
  const wide = useWideScreen();
  const PRICES = (withCost ? ['purchasePrice', 'salePrice', 'vatRate'] : ['salePrice', 'vatRate']) as readonly K[];
  // Yeni kayıtta kapalı; düzenlemede satış fiyatı varsa açık gelir.
  const [pricesOpen, setPricesOpen] = useState(() => !isNew && startsOpen(['salePrice']));
  const [noteOpen, setNoteOpen] = useState(() => startsOpen(['note']));
  const suppliers = useQuery({ queryKey: ['material-suppliers'], queryFn: () => api<string[]>('/materials/suppliers'), staleTime: 60_000, enabled: !disabled && purchaseOpen });
  const extraError = EXTRA.some((k) => e[k]);
  const purchaseError = PURCHASE.some((k) => e[k]);
  const pricesError = (['purchasePrice', 'salePrice', 'vatRate', 'currency'] as const).some((k) => e[k]);
  const noteError = !!e.note;
  useEffect(() => {
    if (extraError) setExtraOpen(true);
    if (purchaseError) setPurchaseOpen(true);
    if (pricesError) setPricesOpen(true);
    if (noteError) setNoteOpen(true);
  }, [extraError, purchaseError, pricesError, noteError]);
  const receiptLeft = MATERIAL_RECEIPT_NAME_MAX - String(form.watch('receiptName') ?? '').length;
  const text = (
    k: Exclude<K, 'showInField'>,
    opts: { hint?: string; ltr?: boolean; decimal?: boolean; numeric?: boolean; className?: string; list?: string; maxLength?: number } = {},
  ) => (
    <Field label={t(k)} error={e[k]?.message as string | undefined} hint={opts.hint} className={opts.className}>
      {(id, d) => (
        <Input
          id={id}
          aria-describedby={d}
          aria-invalid={!!e[k]}
          inputMode={opts.decimal ? 'decimal' : opts.numeric ? 'numeric' : undefined}
          maxLength={opts.maxLength}
          dir={opts.ltr ? 'ltr' : undefined}
          className={opts.ltr ? 'text-start rtl:text-end' : undefined}
          autoComplete="off"
          list={opts.list}
          {...form.register(k)}
        />
      )}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {text('name', { className: 'sm:col-span-2' })}
          {text('code', { hint: isNew ? t('codeHint') : undefined, ltr: true })}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {text('category', { list: 'material-categories' })}
          <datalist id="material-categories">
            {(categories.data ?? []).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field label={t('unit')} error={e.unit?.message}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...form.register('unit')}>
                {STOCK_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {tu(u)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {text('criticalLevel', { decimal: true, hint: t('criticalLevelHint') })}
        </div>
        <Fold id="material-extra" title={t('extraTitle')} summary={summary(EXTRA) || t('extraHint')} open={extraOpen} onToggle={() => setExtraOpen((v) => !v)}>
          <div className="grid gap-4 sm:grid-cols-3">
            {text('brand')}
            {text('model')}
            {text('barcode', { ltr: true })}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {text('accountingCode', { ltr: true, hint: t('accountingCodeHint') })}
            {text('receiptName', { maxLength: MATERIAL_RECEIPT_NAME_MAX, hint: t('receiptNameHint', { left: Math.max(0, receiptLeft) }) })}
            {text('warrantyYears', { numeric: true })}
          </div>
        </Fold>
        <Fold id="material-purchase" title={t('purchaseTitle')} summary={summary(PURCHASE) || t('purchaseHint')} open={purchaseOpen} onToggle={() => setPurchaseOpen((v) => !v)}>
          <div className="grid gap-4 sm:grid-cols-3">
            {text('defaultSupplier', { hint: t('defaultSupplierHint'), list: 'material-suppliers' })}
            <datalist id="material-suppliers">
              {(suppliers.data ?? []).map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {text('shelfLocation', { hint: t('shelfLocationHint') })}
            {text('reorderQuantity', { decimal: true, hint: t('reorderQuantityHint') })}
          </div>
        </Fold>
        <div className="flex flex-col gap-1">
          <Checkbox label={t('showInField')} {...form.register('showInField')} />
          <p className="ps-7 text-[13px] text-muted">{t('showInFieldHint')}</p>
        </div>
      </fieldset>

      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
        {/* Cenk 20.12/22.12: telefonda form kısa kalsın; fiyat ve not da kapalı bölüm, başlıkta dolu alanların özeti. */}
        <Fold plain={wide} id="material-prices" title={t('prices')} summary={summary(PRICES) || t('pricesHint')} open={pricesOpen} onToggle={() => setPricesOpen((v) => !v)}>
          <div className="grid gap-4 sm:grid-cols-4">
            {withCost && text('purchasePrice', { decimal: true, hint: t('purchasePriceHint') })}
            {text('salePrice', { decimal: true })}
            {text('vatRate', { decimal: true })}
            <Field label={t('currency')} error={e.currency?.message}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} {...form.register('currency')}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </Fold>
        <Fold plain={wide} plainTitle={false} id="material-note" title={t('note')} summary={String(form.watch('note') ?? '').trim() || t('noteHint')} open={noteOpen} onToggle={() => setNoteOpen((v) => !v)}>
          <Field label={t('note')} error={e.note?.message}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} {...form.register('note')} />}
          </Field>
        </Fold>
      </fieldset>

      {!disabled && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onSaveAndNew && (
            <Button type="submit" variant="secondary" disabled={form.formState.isSubmitting} onClick={() => (again.current = true)} className="w-full sm:w-auto">
              {t('saveAndNew')}
            </Button>
          )}
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!isNew && !form.formState.isDirty} className="w-full sm:w-auto">
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Formun içinde açılır-kapanır bölüm: kapalıyken dolu alanların özetini gösterir. */
function Fold({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
  plain,
  plainTitle = true,
}: {
  id: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  /** Geniş ekranda katlanmaz: başlıklı düz bölüm (yalnız telefonda/tablette kapalı akordeon). */
  plain?: boolean;
  plainTitle?: boolean;
}) {
  if (plain)
    return (
      <div id={id} className="flex flex-col gap-4 border-t border-line pt-5">
        {plainTitle && <p className="text-sm font-semibold">{title}</p>}
        {children}
      </div>
    );
  return (
    <div data-open={open || undefined} className={cn('acc-section overflow-hidden rounded-lg border', open ? 'border-brand/50' : 'border-line')}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-start">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block truncate text-[13px] text-muted">{summary}</span>
        </span>
        <AccordionChevron open={open} />
      </button>
      <div id={id} className="acc-body flex flex-col gap-4 border-t border-line p-4">
        {children}
      </div>
    </div>
  );
}

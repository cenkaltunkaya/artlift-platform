'use client';
import { useRef } from 'react';
import { Banknote, Check, Package, StickyNote, Warehouse } from 'lucide-react';
import { zodResolver } from '@hookform/resolvers/zod';
import { createMaterialSchema, CURRENCIES, formatDecimalInput, MATERIAL_RECEIPT_NAME_MAX, STOCK_UNITS } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useFormSteps, useRevealInvalid, useStepValidation } from '@/components/ui/accordion';
import { FormActions, FormSection } from '@/components/ui/misc';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { useUnsavedGuard } from '@/lib/unsaved';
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
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const categories = useQuery({ queryKey: ['material-categories'], queryFn: () => api<string[]>('/materials/categories'), staleTime: 60_000, enabled: !disabled });

  const steps = useFormSteps();
  const formRef = useRef<HTMLFormElement>(null);
  const reveal = useRevealInvalid(formRef);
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
        steps?.restart();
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
  }, (errors) => reveal(errors));

  type K = keyof MaterialFormValues;
  // Telefonda yeni kayıt adım adım (FormSteps), ayrıntıda bölümler kapalı akordeon (Cenk 20.12). İleri, o adımın
  // alanlarını denetler; Kaydet'te hatalı alan başka adımda/kapalı bölümdeyse oraya gidilir.
  useStepValidation((names) => form.trigger(names as K[]));
  const val = (k: K) => String(form.watch(k) ?? '').trim();
  const summary = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');
  const suppliers = useQuery({ queryKey: ['material-suppliers'], queryFn: () => api<string[]>('/materials/suppliers'), staleTime: 60_000, enabled: !disabled });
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
  const unit = form.watch('unit');
  const money = (k: 'purchasePrice' | 'salePrice') => val(k) && `${t(k === 'purchasePrice' ? 'purchaseShort' : 'saleShort')} ${val(k)} ${val('currency')}`;

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <fieldset disabled={disabled} className="min-w-0">
        <FormSection
          id="mat-basic"
          icon={<Package />}
          title={t('sectionBasic')}
          description={isNew ? t('sectionBasicHint') : undefined}
          summary={summary([val('code'), val('category'), unit && tu(unit as (typeof STOCK_UNITS)[number])])}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {text('name', { className: 'sm:col-span-2' })}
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
            {text('code', { hint: isNew ? t('codeHint') : undefined, ltr: true })}
          </div>
        </FormSection>

        <FormSection
          id="mat-stock"
          icon={<Warehouse />}
          title={t('sectionStock')}
          description={t('sectionStockHint')}
          summary={summary([val('criticalLevel') && `${t('criticalShort')} ${val('criticalLevel')}`, val('defaultSupplier'), val('shelfLocation') && `${t('shelfShort')} ${val('shelfLocation')}`]) || t('sectionStockHint')}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {text('criticalLevel', { decimal: true, hint: t('criticalLevelHint') })}
            {text('reorderQuantity', { decimal: true, hint: t('reorderQuantityHint') })}
            {text('defaultSupplier', { hint: t('defaultSupplierHint'), list: 'material-suppliers' })}
            <datalist id="material-suppliers">
              {(suppliers.data ?? []).map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {text('shelfLocation', { hint: t('shelfLocationHint') })}
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Checkbox label={t('showInField')} {...form.register('showInField')} />
              <p className="ps-7 text-[13px] text-muted">{t('showInFieldHint')}</p>
            </div>
          </div>
        </FormSection>

        <FormSection
          id="mat-price"
          icon={<Banknote />}
          title={t('prices')}
          description={t('sectionPriceHint')}
          summary={summary([withCost && money('purchasePrice'), money('salePrice'), val('vatRate') && `${t('vatShort')} %${val('vatRate')}`]) || t('sectionPriceHint')}
        >
          <div className="grid gap-4 sm:grid-cols-2">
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
        </FormSection>

        <FormSection
          id="mat-extra"
          icon={<StickyNote />}
          title={t('extraTitle')}
          description={t('sectionExtraHint')}
          summary={summary([val('brand'), val('model'), val('barcode'), val('note') && t('note')]) || t('sectionExtraHint')}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {text('brand')}
            {text('model')}
            {text('barcode', { ltr: true })}
            {text('warrantyYears', { numeric: true })}
            {text('accountingCode', { ltr: true, hint: t('accountingCodeHint') })}
            {text('receiptName', { maxLength: MATERIAL_RECEIPT_NAME_MAX, hint: t('receiptNameHint', { left: Math.max(0, receiptLeft) }) })}
            <Field label={t('note')} error={e.note?.message} className="sm:col-span-2">
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} {...form.register('note')} />}
            </Field>
          </div>
        </FormSection>
      </fieldset>

      {!disabled && (
        <FormActions>
          {onSaveAndNew && (
            <Button type="submit" variant="secondary" disabled={form.formState.isSubmitting} onClick={() => (again.current = true)}>
              {t('saveAndNew')}
            </Button>
          )}
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!isNew && !form.formState.isDirty}>
            <Check className="size-4" aria-hidden />
            {submitLabel}
          </Button>
        </FormActions>
      )}
    </form>
  );
}

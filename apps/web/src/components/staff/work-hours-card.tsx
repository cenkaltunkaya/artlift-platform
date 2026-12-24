'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { FIXED_NATIONAL_HOLIDAYS, WEEKDAYS, workHoursSchema, type WorkHours } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Clock, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
import { api, put } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { useCan } from '@/lib/session';

type Values = z.input<typeof workHoursSchema>;

/** 24 saatlik SS:DD metin alanı; tarayıcının bölge ayarına göre ÖÖ/ÖS göstermez. */
const timeProps = { type: 'text', inputMode: 'numeric', placeholder: '09:00', maxLength: 5, dir: 'ltr', autoComplete: 'off' } as const;

function WorkHoursForm({ initial }: { initial: WorkHours }) {
  const t = useTranslations('workHours');
  const tErr = useTranslations();
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('settings.manage');
  const form = useForm<Values, unknown, WorkHours>({ resolver: zodResolver(workHoursSchema), defaultValues: initial });
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const holidays = useFieldArray({ control: form.control, name: 'holidays' });
  const days = form.watch('days');
  const e = form.formState.errors;

  const submit = form.handleSubmit(async (v) => {
    try {
      const saved = await put<WorkHours>('/settings/work-hours', v);
      qc.setQueryData(['work-hours'], saved);
      void qc.invalidateQueries({ queryKey: ['on-call'] });
      form.reset(saved);
      toast.success(t('saved'));
    } catch (err) {
      apply(err);
    }
  });

  /** Seçilen yılın tarihi sabit resmi tatillerini ekler (olanları tekrar eklemez). */
  const addNational = () => {
    const year = new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0);
    const have = new Set(form.getValues('holidays')?.map((h) => h.date));
    for (const h of FIXED_NATIONAL_HOLIDAYS) {
      const date = `${year}-${h.md}`;
      if (!have.has(date)) holidays.append({ date, name: t(`national.${h.key}`) });
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={!editable} className="flex flex-col gap-6 p-5">
        <div>
          <h3 className="mb-3 text-sm font-semibold">{t('days')}</h3>
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {WEEKDAYS.map((d, i) => {
              const err = e.days?.[i]?.end?.message ?? e.days?.[i]?.start?.message;
              return (
                <li key={d} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                  <span className="w-28">
                    <Checkbox label={t(`weekday.${d}`)} {...form.register(`days.${i}.open`)} />
                  </span>
                  {days?.[i]?.open ? (
                    <span className="flex items-center gap-2">
                      <Input {...timeProps} aria-label={t('start', { day: t(`weekday.${d}`) })} className="h-9 w-20! text-center tabular-nums" {...form.register(`days.${i}.start`)} />
                      <span className="text-muted">–</span>
                      <Input {...timeProps} aria-label={t('end', { day: t(`weekday.${d}`) })} className="h-9 w-20! text-center tabular-nums" {...form.register(`days.${i}.end`)} />
                    </span>
                  ) : (
                    <span className="text-sm text-muted">{t('closed')}</span>
                  )}
                  {err && (
                    <span className="w-full text-[0.8125rem] text-danger" role="alert">
                      {tErr.has(err) ? tErr(err) : tErr("errors.invalid")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <Field label={t('handover')} hint={t('handoverHint')} error={e.handoverTime?.message} className="max-w-xs">
          {(id, d) => <Input id={id} aria-describedby={d} {...timeProps} className="w-20! text-center tabular-nums" {...form.register('handoverTime')} />}
        </Field>

        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">{t('holidays')}</h3>
              <p className="text-[0.8125rem] text-muted">{t('holidaysHint')}</p>
            </div>
            {editable && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={addNational}>
                  <CalendarPlus className="size-4" aria-hidden />
                  {t('addNational')}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => holidays.append({ date: '', name: '' })}>
                  <Plus className="size-4" aria-hidden />
                  {t('addHoliday')}
                </Button>
              </div>
            )}
          </div>
          {/* Denetim 24.12.2026 (backend-saha-12): sabit resmi tatiller her yıl kendiliğinden tatil sayılsın (varsayılan kapalı). */}
          <div className="mb-3">
            <Checkbox label={t('autoNational')} {...form.register('autoNationalHolidays')} />
            <p className="ms-7 text-[0.8125rem] text-muted">{t('autoNationalHint')}</p>
          </div>
          {holidays.fields.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-sm text-muted">{t('noHolidays')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {holidays.fields.map((f, i) => {
                const err = e.holidays?.[i]?.date?.message ?? e.holidays?.[i]?.name?.message;
                return (
                  <li key={f.id} className="flex flex-wrap items-center gap-2">
                    <Input type="date" aria-label={t('holidayDate')} className="h-9 w-44!" {...form.register(`holidays.${i}.date`)} />
                    <Input aria-label={t('holidayName')} placeholder={t('holidayName')} className="h-9 min-w-40 flex-1" {...form.register(`holidays.${i}.name`)} />
                    {editable && (
                      <Button size="sm" variant="ghost" aria-label={t('remove')} onClick={() => holidays.remove(i)}>
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                    {err && (
                      <span className="w-full text-[0.8125rem] text-danger" role="alert">
                        {tErr.has(err) ? tErr(err) : tErr("errors.invalid")}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </fieldset>
      {editable && (
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          {form.formState.isDirty && (
            <Button variant="ghost" onClick={() => form.reset()}>
              {t('discard')}
            </Button>
          )}
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}>
            {t('save')}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Mesai saatleri: bu saatlerin dışında açılan arızalar nöbetçiye düşer. */
export function WorkHoursCard() {
  const t = useTranslations('workHours');
  const q = useQuery({ queryKey: ['work-hours'], queryFn: () => api<WorkHours>('/settings/work-hours') });
  return (
    <Card id="work-hours">
      <CardHeader icon={<Clock />} title={t('title')} description={t('description')} />
      {q.data ? <WorkHoursForm initial={q.data} /> : <Skeleton className="m-5 h-64" />}
    </Card>
  );
}

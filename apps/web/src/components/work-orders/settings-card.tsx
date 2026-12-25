'use client';
import {
  DRIVE_TYPES,
  EN81_COLORS,
  WORK_ORDER_TYPES,
  type En81Color,
  type WorkOrderType,
} from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronDown, Hammer, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import { EN81_DOT, type WorkOrderSettingsView } from '@/lib/work-orders';

let seq = 0;
/** Yeni madde kimliği (firma içinde tekil, en fazla 40 karakter). */
const newId = (p: string) => `${p}-${Date.now().toString(36)}${(++seq).toString(36)}`;

function move<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Açılır bölüm (uzun listeler sayfayı kaplamasın). */
function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-12 w-full items-center gap-2 px-4 text-start text-sm font-medium"
      >
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
        <span className="flex-1">{title}</span>
        <span className="text-xs text-muted tabular-nums">{count}</span>
      </button>
      {open && <div className="border-t border-line p-3">{children}</div>}
    </div>
  );
}

function RowTools({
  i,
  n,
  onMove,
  onRemove,
  label,
  disabled,
}: {
  i: number;
  n: number;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
  label: string;
  disabled: boolean;
}) {
  const t = useTranslations('workOrders.settings');
  if (disabled) return null;
  return (
    <span className="flex shrink-0 items-center">
      <Button
        variant="ghost"
        className="size-10 px-0"
        aria-label={t('up', { title: label })}
        disabled={i === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowUp className="size-4" aria-hidden />
      </Button>
      <Button
        variant="ghost"
        className="size-10 px-0"
        aria-label={t('down', { title: label })}
        disabled={i === n - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDown className="size-4" aria-hidden />
      </Button>
      <Button
        variant="ghost"
        className="size-10 px-0"
        aria-label={t('remove', { title: label })}
        onClick={onRemove}
      >
        <Trash2 className="size-4" aria-hidden />
      </Button>
    </span>
  );
}

/** Firma ayarları: iş emri adım şablonları, EN 81-20 listesi, müşteriye ait işler, son muayene formları, garanti süresi. */
export function WorkOrderSettingsCard() {
  const t = useTranslations('workOrders.settings');
  const q = useQuery({
    queryKey: ['work-order-settings'],
    queryFn: () => api<WorkOrderSettingsView>('/settings/work-orders'),
  });
  return (
    <Card>
      <CardHeader icon={<Hammer />} title={t('title')} description={t('description')} />
      <div className="p-5">{q.data ? <Form initial={q.data} /> : <Skeleton className="h-40" />}</div>
    </Card>
  );
}

function Form({ initial }: { initial: WorkOrderSettingsView }) {
  const t = useTranslations('workOrders.settings');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const ro = !can('settings.manage');
  const [s, setS] = useState<WorkOrderSettingsView>(initial);
  const [months, setMonths] = useState(String(initial.warrantyMonths));
  const [stepType, setStepType] = useState<WorkOrderType>('REVISION');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const up = (fn: (x: WorkOrderSettingsView) => WorkOrderSettingsView) => {
    setDirty(true);
    setS(fn);
  };
  const steps = s.stepTemplates[stepType];
  const setSteps = (list: WorkOrderSettingsView['stepTemplates'][WorkOrderType]) =>
    up((x) => ({ ...x, stepTemplates: { ...x.stepTemplates, [stepType]: list } }));
  const monthsOk = /^\d{1,3}$/.test(months) && Number(months) <= 120;
  const invalid =
    !monthsOk ||
    WORK_ORDER_TYPES.some((k) => s.stepTemplates[k].some((x) => !x.title.trim())) ||
    s.en81Items.some((x) => !x.title.trim() || !x.group.trim()) ||
    s.customerTaskTemplates.some((x) => !x.title.trim()) ||
    (['common', ...DRIVE_TYPES] as const).some((k) => s.inspectionTemplates[k].some((x) => !x.title.trim()));

  const save = async () => {
    setBusy(true);
    try {
      const saved = await put<WorkOrderSettingsView>('/settings/work-orders', {
        ...s,
        warrantyMonths: Number(months),
      });
      qc.setQueryData(['work-order-settings'], saved);
      setS(saved);
      setDirty(false);
      toast.success(tc('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Section
        title={t('steps')}
        count={s.stepTemplates.REVISION.length + s.stepTemplates.INSTALLATION.length}
      >
        <p className="mb-2 text-note text-muted">{t('stepsHint')}</p>
        <div role="tablist" className="mb-3 flex gap-1 rounded-lg bg-canvas p-1">
          {WORK_ORDER_TYPES.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={stepType === k}
              onClick={() => setStepType(k)}
              className={cn(
                'h-9 flex-1 rounded-md text-sm font-medium',
                stepType === k ? 'bg-surface shadow-sm' : 'text-muted',
              )}
            >
              {tw(`type.${k}`)} ({s.stepTemplates[k].length})
            </button>
          ))}
        </div>
        <ol className="flex flex-col gap-2">
          {steps.map((x, i) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              <span className="w-6 text-xs text-muted tabular-nums">{i + 1}.</span>
              <Input
                aria-label={t('stepTitle', { n: i + 1 })}
                value={x.title}
                aria-invalid={!x.title.trim()}
                onChange={(e) =>
                  setSteps(steps.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))
                }
                className="min-w-48 flex-1"
                maxLength={200}
              />
              <Checkbox
                label={t('required')}
                checked={x.required}
                onChange={(e) =>
                  setSteps(steps.map((y, j) => (j === i ? { ...y, required: e.target.checked } : y)))
                }
              />
              <RowTools
                i={i}
                n={steps.length}
                label={x.title}
                disabled={ro}
                onMove={(d) => setSteps(move(steps, i, d))}
                onRemove={() => setSteps(steps.filter((_, j) => j !== i))}
              />
            </li>
          ))}
        </ol>
        {!ro && (
          <Button
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() => setSteps([...steps, { id: newId('st'), title: '', required: true }])}
          >
            <Plus className="size-4" aria-hidden />
            {t('addStep')}
          </Button>
        )}
      </Section>

      <Section title={t('en81')} count={s.en81Items.length}>
        <p className="mb-2 text-note text-muted">{t('en81Hint')}</p>
        <ol className="flex flex-col gap-3">
          {s.en81Items.map((x, i) => {
            const set = (p: Partial<typeof x>) =>
              up((v) => ({ ...v, en81Items: v.en81Items.map((y, j) => (j === i ? { ...y, ...p } : y)) }));
            return (
              <li key={x.id} className="flex flex-col gap-2 rounded-lg border border-line p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={t('en81Group', { n: i + 1 })}
                    value={x.group}
                    aria-invalid={!x.group.trim()}
                    onChange={(e) => set({ group: e.target.value })}
                    className="w-40!"
                    maxLength={80}
                  />
                  <Input
                    aria-label={t('en81Title', { n: i + 1 })}
                    value={x.title}
                    aria-invalid={!x.title.trim()}
                    onChange={(e) => set({ title: e.target.value })}
                    className="min-w-48 flex-1"
                    maxLength={200}
                  />
                  <Select
                    aria-label={t('en81Color', { n: i + 1 })}
                    value={x.color}
                    onChange={(e) => set({ color: e.target.value as En81Color })}
                    className="w-auto!"
                  >
                    {EN81_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {tw(`en81.legend.${c}`)}
                      </option>
                    ))}
                  </Select>
                  <span aria-hidden className={cn('size-4 rounded-full', EN81_DOT[x.color])} />
                  <RowTools
                    i={i}
                    n={s.en81Items.length}
                    label={x.title}
                    disabled={ro}
                    onMove={(d) => up((v) => ({ ...v, en81Items: move(v.en81Items, i, d) }))}
                    onRemove={() => up((v) => ({ ...v, en81Items: v.en81Items.filter((_, j) => j !== i) }))}
                  />
                </div>
                <Input
                  aria-label={t('en81Description', { n: i + 1 })}
                  placeholder={t('descriptionPlaceholder')}
                  value={x.description}
                  onChange={(e) => set({ description: e.target.value })}
                  maxLength={1000}
                />
              </li>
            );
          })}
        </ol>
        {!ro && (
          <Button
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() =>
              up((v) => ({
                ...v,
                en81Items: [
                  ...v.en81Items,
                  {
                    id: newId('en81'),
                    group: v.en81Items.at(-1)?.group ?? '',
                    title: '',
                    description: '',
                    color: 'YELLOW',
                  },
                ],
              }))
            }
          >
            <Plus className="size-4" aria-hidden />
            {t('addEn81')}
          </Button>
        )}
      </Section>

      <Section title={t('tasks')} count={s.customerTaskTemplates.length}>
        <ol className="flex flex-col gap-2">
          {s.customerTaskTemplates.map((x, i) => (
            <li key={x.id} className="flex items-center gap-2">
              <Input
                aria-label={t('taskTitle', { n: i + 1 })}
                value={x.title}
                aria-invalid={!x.title.trim()}
                onChange={(e) =>
                  up((v) => ({
                    ...v,
                    customerTaskTemplates: v.customerTaskTemplates.map((y, j) =>
                      j === i ? { ...y, title: e.target.value } : y,
                    ),
                  }))
                }
                maxLength={200}
              />
              <RowTools
                i={i}
                n={s.customerTaskTemplates.length}
                label={x.title}
                disabled={ro}
                onMove={(d) =>
                  up((v) => ({ ...v, customerTaskTemplates: move(v.customerTaskTemplates, i, d) }))
                }
                onRemove={() =>
                  up((v) => ({
                    ...v,
                    customerTaskTemplates: v.customerTaskTemplates.filter((_, j) => j !== i),
                  }))
                }
              />
            </li>
          ))}
        </ol>
        {!ro && (
          <Button
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() =>
              up((v) => ({
                ...v,
                customerTaskTemplates: [...v.customerTaskTemplates, { id: newId('mt'), title: '' }],
              }))
            }
          >
            <Plus className="size-4" aria-hidden />
            {t('addTask')}
          </Button>
        )}
      </Section>

      {(['common', ...DRIVE_TYPES] as const).map((sec) => {
        const list = s.inspectionTemplates[sec];
        const setList = (l: typeof list) =>
          up((v) => ({ ...v, inspectionTemplates: { ...v.inspectionTemplates, [sec]: l } }));
        return (
          <Section key={sec} title={t('inspection', { section: tw(`section.${sec}`) })} count={list.length}>
            {sec === 'common' && <p className="mb-2 text-note text-muted">{t('inspectionHint')}</p>}
            <ol className="flex flex-col gap-2">
              {list.map((x, i) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={t('inspectionTitle', { n: i + 1 })}
                    value={x.title}
                    aria-invalid={!x.title.trim()}
                    onChange={(e) =>
                      setList(list.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))
                    }
                    className="min-w-48 flex-1"
                    maxLength={200}
                  />
                  <Input
                    aria-label={t('inspectionUnit', { n: i + 1 })}
                    placeholder={t('unitPlaceholder')}
                    value={x.unit ?? ''}
                    onChange={(e) =>
                      setList(list.map((y, j) => (j === i ? { ...y, unit: e.target.value || null } : y)))
                    }
                    className="w-24!"
                    maxLength={20}
                    dir="ltr"
                  />
                  <RowTools
                    i={i}
                    n={list.length}
                    label={x.title}
                    disabled={ro}
                    onMove={(d) => setList(move(list, i, d))}
                    onRemove={() => setList(list.filter((_, j) => j !== i))}
                  />
                </li>
              ))}
            </ol>
            {!ro && (
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() =>
                  setList([
                    ...list,
                    { id: newId(`ins-${sec.toLowerCase().slice(0, 6)}`), title: '', unit: null },
                  ])
                }
              >
                <Plus className="size-4" aria-hidden />
                {t('addInspection')}
              </Button>
            )}
          </Section>
        );
      })}

      <Field label={t('warrantyMonths')} hint={t('warrantyHint')} className="sm:max-w-xs">
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            inputMode="numeric"
            value={months}
            aria-invalid={!monthsOk}
            onChange={(e) => {
              setDirty(true);
              setMonths(e.target.value.replace(/\D/g, ''));
            }}
            dir="ltr"
            className="text-end"
          />
        )}
      </Field>
      {!ro && (
        <div className="flex justify-end">
          <Button loading={busy} disabled={invalid || !dirty} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}

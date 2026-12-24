'use client';
import { EN81_COLORS, type En81Color } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, HardHat, ListChecks, PenLine, Plus, Search, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Input, Select } from '@/components/ui/field';
import { FoldItem } from '@/components/ui/accordion';
import { Card, CardHeader } from '@/components/ui/misc';
import { En81Dot, En81Legend } from '@/components/work-orders/badges';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { EN81_DOT, type WorkOrderSettingsView } from '@/lib/work-orders';

/** Teklifteki EN 81-20 maddesi (API görünümü). */
export type QuoteEn81Item = {
  id: string;
  position: number;
  itemId: string | null;
  elevator: { id: string; code: string; name: string } | null;
  group: string;
  title: string;
  description: string;
  color: En81Color;
  note: string;
  linePosition: number | null;
  /** Bağlı kalemin kimliği (sunucu linePosition'dan türetir). */
  lineId?: string | null;
};
export type QuoteCustomerTask = { id: string; position: number; templateId: string | null; title: string };

export type En81State = {
  key: string;
  itemId: string | null;
  elevatorId: string | null;
  group: string;
  title: string;
  description: string;
  color: En81Color;
  note: string;
  /** Bağlı fiyat kaleminin formdaki anahtarı (sıra değil): kalem silinip sıralar kaydığında bağlantı kaymaz. */
  lineKey: string | null;
};
export type TaskState = { key: string; templateId: string | null; title: string };

let seq = 0;
const k = () => `w${++seq}`;

/** Formdaki kalem: anahtar ve (kayıtlı kalemse) kimlik. */
export type LineRef = { key: string; id?: string };

/** `lines`: formdaki kalemler, sunucudaki sırayla (bağlantı önce kimlikle, yoksa sırayla eşlenir). */
export const en81FromDetail = (items: QuoteEn81Item[] | undefined, lines: LineRef[] = []): En81State[] =>
  (items ?? []).map((i) => ({
    key: k(),
    itemId: i.itemId,
    elevatorId: i.elevator?.id ?? null,
    group: i.group,
    title: i.title,
    description: i.description,
    color: i.color,
    note: i.note,
    lineKey: (i.lineId ? lines.find((l) => l.id === i.lineId)?.key : i.linePosition ? lines[i.linePosition - 1]?.key : undefined) ?? null,
  }));
export const tasksFromDetail = (items: QuoteCustomerTask[] | undefined): TaskState[] =>
  (items ?? []).map((x) => ({ key: k(), templateId: x.templateId, title: x.title }));

/**
 * API gövdesi: şablon maddesi kimlikle, serbest madde başlıkla gider. Kayıtlı kaleme bağlantı kalem kimliğiyle
 * (`lineId`), yeni kaleme sırasıyla (`linePosition`) gider; formda olmayan kaleme bağlantı düşer.
 */
export function workItemsBody(en81: En81State[], tasks: TaskState[], lines: LineRef[]) {
  const link = (key: string | null) => {
    const idx = key ? lines.findIndex((l) => l.key === key) : -1;
    if (idx < 0) return { linePosition: null };
    const id = lines[idx]!.id;
    return id ? { lineId: id } : { linePosition: idx + 1 };
  };
  return {
    en81Items: en81.map((i) => {
      const common = {
        elevatorId: i.elevatorId,
        color: i.color,
        note: i.note.trim(),
        ...link(i.lineKey),
      };
      return i.itemId
        ? { itemId: i.itemId, ...common }
        : { title: i.title.trim(), group: i.group.trim() || undefined, ...common };
    }),
    customerTasks: tasks.map((x) =>
      x.templateId ? { templateId: x.templateId } : { title: x.title.trim() },
    ),
  };
}

export const workItemsInvalid = (en81: En81State[], tasks: TaskState[]) =>
  en81.some((i) => !i.itemId && !i.title.trim()) || tasks.some((x) => !x.templateId && !x.title.trim());

export const useWorkOrderSettings = (enabled = true) =>
  useQuery({
    queryKey: ['work-order-settings'],
    queryFn: () => api<WorkOrderSettingsView>('/settings/work-orders'),
    staleTime: 60_000,
    enabled,
  });

function ColorPicker({
  value,
  onChange,
  label,
}: {
  value: En81Color;
  onChange: (c: En81Color) => void;
  label: string;
}) {
  const t = useTranslations('workOrders.en81');
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {EN81_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={t(`legend.${c}`)}
          title={t(`legend.${c}`)}
          onClick={() => onChange(c)}
          className={cn(
            'flex size-10 items-center justify-center rounded-lg border',
            value === c ? 'border-ink bg-canvas' : 'border-transparent',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'size-5 rounded-full',
              EN81_DOT[c],
              value === c && 'ring-2 ring-surface ring-offset-2 ring-offset-ink/40',
            )}
          />
        </button>
      ))}
    </div>
  );
}

/** Firma listesinden gruplu madde seçimi (arama ile). */
function En81PickDialog({
  open,
  onOpenChange,
  settings,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  settings: WorkOrderSettingsView;
  onPick: (ids: string[]) => void;
}) {
  const t = useTranslations('quotes.workItems');
  const tc = useTranslations('common');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const query = q.trim().toLocaleLowerCase('tr');
  const items = settings.en81Items.filter(
    (i) => !query || `${i.group} ${i.title}`.toLocaleLowerCase('tr').includes(query),
  );
  const groups = [...new Set(items.map((i) => i.group))];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={t('pickTitle')}
      description={t('pickText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={!picked.length}
            onClick={() => {
              onPick(picked);
              setPicked([]);
              setQ('');
              onOpenChange(false);
            }}
          >
            {t('pickConfirm', { count: picked.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('pickSearch')}
            aria-label={t('pickSearch')}
            className="ps-9"
          />
        </div>
        <En81Legend />
        <div className="flex max-h-[50dvh] flex-col gap-3 overflow-y-auto">
          {groups.map((g) => (
            <fieldset key={g}>
              <legend className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{g}</legend>
              <ul className="flex flex-col">
                {items
                  .filter((i) => i.group === g)
                  .map((i) => (
                    <li key={i.id}>
                      <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-canvas">
                        <Checkbox
                          checked={picked.includes(i.id)}
                          onChange={(e) =>
                            setPicked((p) => (e.target.checked ? [...p, i.id] : p.filter((x) => x !== i.id)))
                          }
                          className="mt-0.5"
                        />
                        <En81Dot color={i.color} className="mt-1" />
                        <span className="text-sm">{i.title}</span>
                      </label>
                    </li>
                  ))}
              </ul>
            </fieldset>
          ))}
          {!items.length && <p className="text-sm text-muted">{t('pickEmpty')}</p>}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Revizyon/montaj teklifinde EN 81-20 tespitleri (asansör başına; renk, not, isteğe bağlı fiyat kalemi bağlantısı)
 * ve müşteriye ait işler (firma listesinden + serbest).
 */
export function WorkItemsEditor({
  elevators,
  lines,
  en81,
  setEn81,
  tasks,
  setTasks,
  showEn81,
  tasksOpenByDefault = false,
}: {
  elevators: { id: string; code: string; name: string }[];
  lines: { key: string; name: string }[];
  en81: En81State[];
  setEn81: (fn: (x: En81State[]) => En81State[]) => void;
  tasks: TaskState[];
  setTasks: (fn: (x: TaskState[]) => TaskState[]) => void;
  showEn81: boolean;
  /** Müşteriye ait işler bölümü: montajda açık, revizyonda kapalı gelir (başlıkta seçili sayı yazar). */
  tasksOpenByDefault?: boolean;
}) {
  const t = useTranslations('quotes.workItems');
  const [tasksOpenRaw, setTasksOpen] = useState(tasksOpenByDefault);
  const tasksBad = tasks.some((x) => !x.templateId && !x.title.trim());
  const tasksOpen = tasksOpenRaw || tasksBad;
  const settings = useWorkOrderSettings();
  const [pickOpen, setPickOpen] = useState(false);
  const [forElevator, setForElevator] = useState('');
  const [freeTask, setFreeTask] = useState('');
  const elevatorId = elevators.length === 1 ? elevators[0]!.id : forElevator || null;
  const set = (key: string, p: Partial<En81State>) =>
    setEn81((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const s = settings.data;

  return (
    <>
      {showEn81 && (
        <Card>
          <CardHeader icon={<ClipboardList />} title={t('en81Title')} description={t('en81Hint')} />
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            <En81Legend />
            {elevators.length > 1 && (
              <Select
                aria-label={t('forElevator')}
                value={forElevator}
                onChange={(e) => setForElevator(e.target.value)}
                className="sm:max-w-sm"
              >
                <option value="">{t('allElevators')}</option>
                {elevators.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.code})
                  </option>
                ))}
              </Select>
            )}
            {en81.length > 0 && (
              <ol className="flex flex-col gap-2">
                {en81.map((i, n) => {
                  const el = elevators.find((e) => e.id === i.elevatorId);
                  return (
                    <li
                      key={i.key}
                      className="rounded-xl border border-line p-3"
                      aria-label={t('itemN', { n: n + 1, title: i.title || t('freeItem') })}
                    >
                      <div className="flex items-start gap-2">
                        <En81Dot color={i.color} className="mt-2.5" />
                        <div className="min-w-0 flex-1">
                          {i.itemId ? (
                            <>
                              <p className="pt-1.5 text-sm font-medium">{i.title}</p>
                              <p className="text-xs text-muted">
                                {i.group}
                                {el ? ` · ${el.code}` : ''}
                              </p>
                            </>
                          ) : (
                            <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                              <Input
                                aria-label={t('freeGroup')}
                                placeholder={t('freeGroup')}
                                value={i.group}
                                onChange={(e) => set(i.key, { group: e.target.value })}
                                maxLength={80}
                              />
                              <Input
                                aria-label={t('freeTitle')}
                                placeholder={t('freeTitle')}
                                value={i.title}
                                onChange={(e) => set(i.key, { title: e.target.value })}
                                aria-invalid={!i.title.trim()}
                                maxLength={200}
                              />
                            </div>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          className="h-10 shrink-0 px-3"
                          aria-label={t('remove', { title: i.title || String(n + 1) })}
                          onClick={() => setEn81((xs) => xs.filter((x) => x.key !== i.key))}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <ColorPicker
                          value={i.color}
                          onChange={(c) => set(i.key, { color: c })}
                          label={t('color')}
                        />
                        <Input
                          aria-label={t('note')}
                          placeholder={t('note')}
                          value={i.note}
                          onChange={(e) => set(i.key, { note: e.target.value })}
                          className="min-w-40 flex-1"
                          maxLength={500}
                        />
                        <Select
                          aria-label={t('linkLine')}
                          value={i.lineKey && lines.some((l) => l.key === i.lineKey) ? i.lineKey : ''}
                          onChange={(e) => set(i.key, { lineKey: e.target.value || null })}
                          className="w-auto! max-w-56 text-sm"
                        >
                          <option value="">{t('noLine')}</option>
                          {lines.map((l, j) => (
                            <option key={l.key} value={l.key}>
                              {j + 1}. {l.name || t('unnamedLine')}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {!en81.length && <p className="text-sm text-muted">{t('en81Empty')}</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                className="h-11 sm:h-10"
                disabled={!s}
                onClick={() => setPickOpen(true)}
              >
                <ListChecks className="size-4" aria-hidden />
                {t('pick')}
              </Button>
              <Button
                variant="secondary"
                className="h-11 sm:h-10"
                onClick={() =>
                  setEn81((xs) => [
                    ...xs,
                    {
                      key: k(),
                      itemId: null,
                      elevatorId,
                      group: '',
                      title: '',
                      description: '',
                      color: 'YELLOW',
                      note: '',
                      lineKey: null,
                    },
                  ])
                }
              >
                <PenLine className="size-4" aria-hidden />
                {t('addFree')}
              </Button>
            </div>
          </div>
          {s && (
            <En81PickDialog
              open={pickOpen}
              onOpenChange={setPickOpen}
              settings={s}
              onPick={(ids) =>
                setEn81((xs) => [
                  ...xs,
                  ...ids.map((id) => {
                    const it = s.en81Items.find((x) => x.id === id)!;
                    return {
                      key: k(),
                      itemId: it.id,
                      elevatorId,
                      group: it.group,
                      title: it.title,
                      description: it.description,
                      color: it.color,
                      note: '',
                      lineKey: null,
                    };
                  }),
                ])
              }
            />
          )}
        </Card>
      )}

      <FoldItem open={tasksOpen} onToggle={() => setTasksOpen(!tasksOpen)}>
      <Card>
        <CardHeader icon={<HardHat />} title={t('tasksTitle')} description={tasksOpen ? t('tasksHint') : t('tasksSummary', { count: tasks.length })} />
        <div className="flex flex-col gap-3 p-4 sm:p-5">
          <div className="grid gap-1 sm:grid-cols-2">
            {s?.customerTaskTemplates.map((tpl) => {
              const on = tasks.some((x) => x.templateId === tpl.id);
              return (
                <label
                  key={tpl.id}
                  className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-canvas"
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={on}
                    onChange={(e) =>
                      setTasks((xs) =>
                        e.target.checked
                          ? [...xs, { key: k(), templateId: tpl.id, title: tpl.title }]
                          : xs.filter((x) => x.templateId !== tpl.id),
                      )
                    }
                  />
                  <span className="text-sm">{tpl.title}</span>
                </label>
              );
            })}
          </div>
          {tasks.filter((x) => !x.templateId).length > 0 && (
            <ul className="flex flex-col gap-2">
              {tasks
                .filter((x) => !x.templateId)
                .map((x) => (
                  <li key={x.key} className="flex items-center gap-2">
                    <Input
                      aria-label={t('freeTask')}
                      value={x.title}
                      onChange={(e) =>
                        setTasks((xs) =>
                          xs.map((y) => (y.key === x.key ? { ...y, title: e.target.value } : y)),
                        )
                      }
                      maxLength={200}
                    />
                    <Button
                      variant="ghost"
                      className="h-10 px-3"
                      aria-label={t('remove', { title: x.title })}
                      onClick={() => setTasks((xs) => xs.filter((y) => y.key !== x.key))}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              aria-label={t('freeTask')}
              placeholder={t('freeTask')}
              value={freeTask}
              onChange={(e) => setFreeTask(e.target.value)}
              maxLength={200}
            />
            <Button
              variant="secondary"
              disabled={!freeTask.trim()}
              onClick={() => {
                setTasks((xs) => [...xs, { key: k(), templateId: null, title: freeTask.trim() }]);
                setFreeTask('');
              }}
            >
              <Plus className="size-4" aria-hidden />
              {t('addTask')}
            </Button>
          </div>
        </div>
      </Card>
      </FoldItem>
    </>
  );
}

/** Salt okunur: tekliften EN 81-20 tespitleri ve müşteriye ait işler (ofis ve portal; fiyat içermez). */
export function WorkItemsView({
  en81Items,
  customerTasks,
  portal = false,
}: {
  en81Items?: QuoteEn81Item[];
  customerTasks?: QuoteCustomerTask[];
  /** Müşteri ekranı: başlık standart numarası yerine ne olduğunu söyler (ekran-portal-18). */
  portal?: boolean;
}) {
  const t = useTranslations('quotes.workItems');
  if (!en81Items?.length && !customerTasks?.length) return null;
  return (
    <>
      {!!en81Items?.length && (
        <Card>
          <CardHeader title={portal ? t('en81TitlePortal') : t('en81Title')} />
          <div className="px-5 pt-3">
            <En81Legend />
          </div>
          <ul className="divide-y divide-line">
            {en81Items.map((i) => (
              <li key={i.id} className="flex items-start gap-3 px-5 py-3 text-sm">
                <En81Dot color={i.color} className="mt-1" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{i.title}</span>
                  <span className="block text-[0.8125rem] text-muted">
                    {[
                      i.group,
                      i.elevator?.code,
                      i.linePosition ? t('linkedLine', { n: i.linePosition }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {i.note && <span className="block text-[0.8125rem]">{i.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!!customerTasks?.length && (
        <Card>
          <CardHeader title={t('tasksTitle')} description={t('tasksViewHint')} />
          <ul className="list-disc px-5 py-3 ps-10 text-sm">
            {customerTasks.map((x) => (
              <li key={x.id} className="py-0.5">
                {x.title}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

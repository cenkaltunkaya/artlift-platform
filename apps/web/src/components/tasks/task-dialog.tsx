'use client';
import { addDays, istanbulDate, taskDueIso, TASK_DEFAULT_TIME, TASK_PRIORITIES, TASK_RECURRENCES, type TaskPriority, type TaskRecurrence } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListTodo } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { api, ApiError, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { serverNow } from '@/lib/server-clock';
import { useMe } from '@/lib/session';
import type { Task, TaskAssignee, TaskRef } from '@/lib/tasks';
import { PRIORITY_BAR } from '@/components/tasks/task-row';
import { PartnerPicker, PlacePicker } from '@/components/tasks/task-pickers';
import type { PartnerRef } from '@/lib/tasks';

const istanbulTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Istanbul' }).format(new Date(iso));

const chip = (on: boolean) =>
  cn(
    'h-9 shrink-0 rounded-full border px-3 text-[0.8125rem] font-medium whitespace-nowrap transition-colors',
    on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
  );

/**
 * Görev aç / düzenle (Ar-Ge tur 11). Kime (görevleri görebilen personel), ne zaman (gün + saat, Türkiye saati; saat boşsa
 * 09:00; "Tarihsiz" de olur), öncelik (24.12.2026), ne yapılacak. Ayrıntı sayfasından açılınca bağlı kayıt hazır gelir ve değiştirilemez.
 */
export function TaskDialog({
  open,
  onOpenChange,
  task,
  refTo,
  defaultTitle,
  initialPartner,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Verilirse düzenleme. */
  task?: Task;
  refTo?: TaskRef | null;
  defaultTitle?: string;
  /** Çözüm ortağı kartından açılınca firma hazır gelir. */
  initialPartner?: PartnerRef;
  onSaved?: (t: Task) => void;
}) {
  const t = useTranslations('tasks');
  const tc = useTranslations('common');
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const today = istanbulDate(new Date(serverNow()));
  const [title, setTitle] = useState(task?.title ?? defaultTitle ?? '');
  const [note, setNote] = useState(task?.note ?? '');
  const [assigneeId, setAssigneeId] = useState(task?.assignee.id ?? me.user.id);
  const [date, setDate] = useState(task ? (task.dueAt ? istanbulDate(new Date(task.dueAt)) : '') : today);
  // Saat boşsa görev saatsizdir (yalnız gün; Cenk 24.12: görevlerin çoğunda saat olmayacak).
  const [time, setTime] = useState(task?.dueAt && !task.allDay ? istanbulTime(task.dueAt) : '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'NORMAL');
  const [recurrence, setRecurrence] = useState<TaskRecurrence | ''>(task?.recurrence ?? '');
  // Nerede / kimin için ve çözüm ortağı (24.12.2026).
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(task?.customer ?? null);
  const [placeText, setPlaceText] = useState(task?.placeText ?? '');
  const [partner, setPartner] = useState<PartnerRef | null>(task?.partner ?? initialPartner ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const people = useQuery({ queryKey: ['tasks', 'assignees'], queryFn: () => api<TaskAssignee[]>('/tasks/assignees'), enabled: open, staleTime: 60_000 });
  const ref = task?.ref ?? refTo ?? null;
  // Bağlı kayıtta ve alt görevde cari kayıttan / üst görevden gelir.
  const placeLocked = !!ref || !!task?.parentId;

  const quick = [
    { key: 'today', date: today },
    { key: 'tomorrow', date: addDays(today, 1) },
    { key: 'week', date: addDays(today, 7) },
  ] as const;

  const save = async () => {
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = 'errors.required';
    if (Object.keys(next).length) return setErrors(next);
    setErrors({});
    setBusy(true);
    try {
      const dueAt = date ? taskDueIso(date, time || TASK_DEFAULT_TIME) : null;
      const allDay = !!date && !time;
      const rec = date && !task?.parentId ? recurrence || null : null;
      const place = { ...(placeLocked ? {} : { customerId: customer?.id ?? null }), placeText: customer ? null : placeText.trim() || null, partnerId: partner?.id ?? null };
      const saved = task
        ? await patch<Task>(`/tasks/${task.id}`, { version: task.version, title: title.trim(), note: note.trim() || null, assigneeId, dueAt, allDay, priority, recurrence: rec, ...place })
        : await post<Task>('/tasks', { title: title.trim(), note: note.trim() || null, assigneeId, dueAt, allDay, priority, recurrence: rec, ...place, ref: ref ? { type: ref.type, id: ref.id } : null });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(task ? t('updated') : t('created'));
      onSaved?.(saved);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields && Object.keys(e.body.fields).length) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      icon={<ListTodo />}
      title={task ? t('edit') : t('new')}
      description={ref ? t('linkedTo', { type: t(`refType.${ref.type}`), label: ref.label ?? '' }) : t('newHint')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('field.title')} error={errors.title}>
          {(id, dd) => (
            <Input id={id} aria-describedby={dd} aria-invalid={!!errors.title} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('field.titlePlaceholder')} autoFocus maxLength={200} />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('field.place')} hint={placeLocked ? undefined : t('field.placeHint')} error={errors.customerId ?? errors.placeText}>
            {(id, dd) =>
              placeLocked && !customer ? (
                <Input id={id} aria-describedby={dd} value={ref?.label ?? ''} disabled />
              ) : (
                <PlacePicker id={id} describedBy={dd} customer={customer} text={placeText} locked={placeLocked} onCustomer={setCustomer} onText={setPlaceText} />
              )
            }
          </Field>
          <Field label={t('field.partner')} error={errors.partnerId}>
            {(id, dd) => <PartnerPicker id={id} describedBy={dd} partner={partner} onChange={setPartner} />}
          </Field>
        </div>
        <Field label={t('field.assignee')} error={errors.assigneeId}>
          {(id, dd) => (
            <Select id={id} aria-describedby={dd} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              {!people.data?.some((p) => p.id === assigneeId) && <option value={assigneeId}>{task?.assignee.name ?? `${me.user.firstName} ${me.user.lastName}`}</option>}
              {people.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === me.user.id ? t('me', { name: `${p.firstName} ${p.lastName}` }) : `${p.firstName} ${p.lastName}`}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="task-when-label">
            {t('field.when')}
          </span>
          <div role="group" aria-labelledby="task-when-label" className="flex flex-wrap gap-2">
            {quick.map((q) => (
              <button key={q.key} type="button" aria-pressed={date === q.date} onClick={() => setDate(q.date)} className={chip(date === q.date)}>
                {t(`quick.${q.key}`)}
              </button>
            ))}
            <button type="button" aria-pressed={!date} onClick={() => setDate('')} className={chip(!date)}>
              {t('quick.none')}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('field.date')} error={errors.dueAt}>
              {(id, dd) => <Input id={id} aria-describedby={dd} aria-invalid={!!errors.dueAt} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
            </Field>
            <Field label={t('field.time')} hint={t('field.timeHint')}>
              {(id, dd) => <Input id={id} aria-describedby={dd} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}
            </Field>
          </div>
          {!task?.parentId && (
            <Field label={t('field.recurrence')} hint={date ? undefined : t('field.recurrenceHint')}>
              {(id, dd) => (
                <Select id={id} aria-describedby={dd} disabled={!date} value={date ? recurrence : ''} onChange={(e) => setRecurrence(e.target.value as TaskRecurrence | '')} data-testid="task-recurrence">
                  <option value="">{t('recurrence.none')}</option>
                  {TASK_RECURRENCES.map((r) => (
                    <option key={r} value={r}>
                      {t(`recurrence.${r}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="task-priority-label">
            {t('field.priority')}
          </span>
          <div role="radiogroup" aria-labelledby="task-priority-label" className="flex flex-wrap gap-2">
            {TASK_PRIORITIES.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={priority === p} onClick={() => setPriority(p)} className={chip(priority === p)}>
                <span aria-hidden className={cn('me-1.5 inline-block size-2.5 rounded-full', p === 'NORMAL' ? 'bg-muted/60' : PRIORITY_BAR[p])} />
                {t(`priority.${p}`)}
              </button>
            ))}
          </div>
        </div>
        <Field label={t('field.note')} error={errors.note}>
          {(id, dd) => <Textarea id={id} aria-describedby={dd} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('field.notePlaceholder')} />}
        </Field>
      </div>
    </Dialog>
  );
}

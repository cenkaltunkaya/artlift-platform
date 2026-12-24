'use client';
import { taskSnoozeOptions } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { AlarmClock, Check, ListTodo, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { PRIORITY_BAR, PRIORITY_TEXT_CLASS, SnoozeDialog, TaskCheck, useTaskActions, useTaskScope } from '@/components/tasks/task-row';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { TaskSubtasks } from '@/components/tasks/task-subtasks';
import { TaskFiles } from '@/components/tasks/task-files';
import { ContactActions } from '@/components/contacts/contact-actions';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { displayPhone, useDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useCan } from '@/lib/session';
import { taskRefHref, type Task } from '@/lib/tasks';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  );
}

/**
 * Görev ayrıntısı (24.12.2026, Todoist düzeni): göreve dokununca açılan pencere. Başlık çentikle birlikte; altta
 * son zaman, öncelik, kime, bağlı kayıt, not, kim açtı / tamamladı. Düğmeler: Tamamla (Geri aç), Ertele, Düzenle, Sil.
 */
export function TaskDetailDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const t = useTranslations('tasks');
  const tp = useTranslations('stock.suppliers');
  const d = useDate();
  const can = useCan();
  const actions = useTaskActions(task);
  const { manage, meId } = useTaskScope();
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const refHref = taskRefHref(task.ref, can);
  const refText = task.ref ? [t(`refType.${task.ref.type}`), task.ref.label].filter(Boolean).join(' · ') : null;
  const options = taskSnoozeOptions(new Date(serverNow()));

  if (editing) return <TaskDialog open onOpenChange={(o) => !o && setEditing(false)} task={task} />;
  if (picking) return <SnoozeDialog task={task} onClose={() => setPicking(false)} onSnooze={actions.snooze} />;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      icon={<ListTodo />}
      title={t('detailTitle')}
      size="md"
      footer={
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-row-reverse sm:items-center" data-testid="task-detail-actions">
          {actions.canComplete && (
            <Button
              className="col-span-2"
              onClick={async () => {
                if (await actions.complete()) onClose();
              }}
            >
              <Check className="size-4" aria-hidden />
              {t('complete')}
            </Button>
          )}
          {actions.canReopen && (
            <Button variant="secondary" className="col-span-2" onClick={() => void actions.reopen().then(onClose)}>
              <RotateCcw className="size-4" aria-hidden />
              {t('reopen')}
            </Button>
          )}
          {actions.canSnooze && (
            <Menu>
              <MenuTrigger asChild>
                <Button variant="secondary">
                  <AlarmClock className="size-4" aria-hidden />
                  {t('snooze')}
                </Button>
              </MenuTrigger>
              <MenuContent>
                {options.map((o) => (
                  <MenuItem key={o.key} onSelect={() => void actions.snooze(o.dueAt)}>
                    {t(`snoozeOption.${o.key}`)}
                  </MenuItem>
                ))}
                <MenuItem onSelect={() => setPicking(true)}>{t('snoozeOption.PICK')}</MenuItem>
              </MenuContent>
            </Menu>
          )}
          {actions.canEdit && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              {t('edit')}
            </Button>
          )}
          <span className="hidden flex-1 sm:block" />
          {actions.canDelete && (
            <Button variant="ghost" className="col-span-2 text-danger sm:col-span-1" onClick={() => actions.remove(onClose)}>
              <Trash2 className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          )}
        </div>
      }
    >
      <div data-testid="task-detail">
        <div className="flex items-start gap-3">
          <TaskCheck task={task} actions={actions} onDone={onClose} />
          <div className="min-w-0 flex-1">
            <h3 className={cn('text-lg leading-6 font-semibold text-ink', task.status !== 'OPEN' && 'text-muted line-through decoration-muted/60')}>{task.title}</h3>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {task.overdue && <Badge tone="danger">{t('overdue')}</Badge>}
              {task.status !== 'OPEN' && <Badge tone={task.status === 'DONE' ? 'success' : 'neutral'}>{t(`status.${task.status}`)}</Badge>}
              {task.priority !== 'NORMAL' && (
                <span className={cn('inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-semibold', PRIORITY_TEXT_CLASS[task.priority])}>
                  <span aria-hidden className={cn('size-2 rounded-full', PRIORITY_BAR[task.priority])} />
                  {t(`priority.${task.priority}`)}
                </span>
              )}
            </div>
          </div>
        </div>
        {task.note && <p className="mt-3 rounded-lg bg-canvas px-3 py-2.5 text-sm whitespace-pre-line text-ink">{task.note}</p>}
        <TaskSubtasks task={task} manage={manage} canTick={manage || task.assignee.id === meId} />
        <TaskFiles task={task} manage={manage} meId={meId} />
        <dl className="mt-3 divide-y divide-line">
          <Row label={t('field.when')}>
            <span className={cn(task.overdue && 'font-medium text-danger')}>{task.dueAt ? (task.allDay ? `${d.date(task.dueAt)} · ${t('allDay')}` : d.dateTime(task.dueAt)) : t('noDate')}</span>
          </Row>
          {task.recurrence && <Row label={t('field.recurrence')}>{t(`recurrence.${task.recurrence}`)}</Row>}
          <Row label={t('field.assignee')}>{task.assignee.name}</Row>
          {refText && (
            <Row label={t('field.ref')}>
              {refHref ? (
                <Link href={refHref} className="text-brand hover:underline">
                  {refText}
                </Link>
              ) : (
                refText
              )}
            </Row>
          )}
          {!task.customer && task.placeText && <Row label={t('field.place')}>{task.placeText}</Row>}
          {task.customer && task.ref?.type !== 'CUSTOMER' && (
            <Row label={t('field.place')}>
              {can('customer.read') ? (
                <Link href={`/customers/${task.customer.id}`} className="text-brand hover:underline">
                  {task.customer.name}
                </Link>
              ) : (
                task.customer.name
              )}
            </Row>
          )}
          {task.partner && (
            <Row label={t('field.partner')}>
              <div className="flex flex-col gap-2" data-testid="task-partner-detail">
                <div className="flex flex-wrap items-center gap-2">
                  {can('stock.read') ? (
                    <Link href={`/stock/suppliers/${task.partner.id}`} className="font-medium text-brand hover:underline">
                      {task.partner.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{task.partner.name}</span>
                  )}
                  <ContactActions name={task.partner.name} phone={task.partner.phone} email={null} compact />
                </div>
                {task.partner.contacts.map((c) => (
                  <div key={c.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{c.name}</span>
                      <span className="block truncate text-xs text-muted">{[tp(`department.${c.department}`), c.phone && displayPhone(c.phone)].filter(Boolean).join(' · ')}</span>
                    </span>
                    <ContactActions name={c.name} phone={c.phone} email={c.email} compact />
                  </div>
                ))}
              </div>
            </Row>
          )}
          <Row label={t('field.createdBy')}>{t('createdBy', { name: task.createdByName ?? '', when: d.dateTime(task.createdAt) })}</Row>
          {task.status === 'DONE' && task.completedAt && (
            <Row label={t('status.DONE')}>
              {t('doneBy', { name: task.completedByName ?? '', when: d.dateTime(task.completedAt) })}
              {task.completionNote && <span className="block text-muted">{task.completionNote}</span>}
            </Row>
          )}
          {task.status === 'CANCELLED' && task.cancelledAt && <Row label={t('status.CANCELLED')}>{d.dateTime(task.cancelledAt)}</Row>}
        </dl>
      </div>
      {actions.dialog}
    </Dialog>
  );
}

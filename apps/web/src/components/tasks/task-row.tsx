'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, Check, Ellipsis, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Badge } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import { taskRefHref, type Task } from '@/lib/tasks';

/** Kapsamı "kendi işleri" olan kişi (hazır Teknisyen): yalnız kendi görevleri, açma/düzenleme yok. */
export function useTaskScope() {
  const me = useMe();
  const can = useCan();
  const scoped = me.dataScope === 'ASSIGNED' && !me.isOwner;
  return { scoped, manage: can('task.manage') && !scoped, meId: me.user.id };
}

/**
 * Görev satırı (Ar-Ge tur 11): başlık, not, son zaman (gecikti kırmızı), kime, bağlı kayıt. "Tamamla" atanan kişide ve
 * görev yöneticisinde; "Düzenle / İptal et" yalnız görev yöneticisinde. `hideRef`: kayıt kartında kayıt tekrar yazılmaz.
 */
export function TaskRow({ task, hideRef, compact }: { task: Task; hideRef?: boolean; compact?: boolean }) {
  const t = useTranslations('tasks');
  const d = useDate();
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const { manage, meId } = useTaskScope();
  const [completing, setCompleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const open = task.status === 'OPEN';
  const canComplete = open && (manage || task.assignee.id === meId);
  const refHref = taskRefHref(task.ref, can);
  const refText = task.ref ? [t(`refType.${task.ref.type}`), task.ref.label].filter(Boolean).join(' · ') : null;
  const cancel = () =>
    confirm({
      title: t('cancelTitle'),
      description: t('cancelText'),
      confirmLabel: t('cancel'),
      danger: true,
      run: async () => {
        try {
          await post(`/tasks/${task.id}/cancel`);
          void qc.invalidateQueries({ queryKey: ['tasks'] });
          toast.success(t('cancelled'));
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });

  return (
    <li className="flex flex-wrap gap-x-3 gap-y-2 px-4 py-3" data-testid="task-row">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('font-medium', !open && 'text-muted line-through decoration-muted/60')}>{task.title}</span>
          {task.overdue && <Badge tone="danger">{t('overdue')}</Badge>}
          {task.status === 'DONE' && <Badge tone="success">{t('status.DONE')}</Badge>}
          {task.status === 'CANCELLED' && <Badge>{t('status.CANCELLED')}</Badge>}
        </div>
        {task.note && !compact && <p className="mt-1 text-sm whitespace-pre-line text-ink">{task.note}</p>}
        <p className="mt-1 text-xs text-muted">
          <span className={cn(task.overdue && 'font-medium text-danger')}>{t('due', { when: d.dateTime(task.dueAt) })}</span>
          {' · '}
          {task.assignee.id === meId ? t('toMe') : t('to', { name: task.assignee.name ?? '' })}
          {!hideRef && refText && (
            <>
              {' · '}
              {refHref ? (
                <Link href={refHref} className="hover:text-brand hover:underline">
                  {refText}
                </Link>
              ) : (
                refText
              )}
            </>
          )}
          {!hideRef && task.customer && task.ref?.type !== 'CUSTOMER' && (
            <>
              {' · '}
              {can('customer.read') ? (
                <Link href={`/customers/${task.customer.id}`} className="hover:text-brand hover:underline">
                  {task.customer.name}
                </Link>
              ) : (
                task.customer.name
              )}
            </>
          )}
        </p>
        {task.status === 'DONE' && task.completedAt && (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs text-success">
            <Check className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>
              {t('doneBy', { name: task.completedByName ?? '', when: d.dateTime(task.completedAt) })}
              {task.completionNote && <span className="text-ink"> · {task.completionNote}</span>}
            </span>
          </p>
        )}
      </div>
      {(canComplete || (manage && open)) && (
        <div className="flex shrink-0 items-start gap-2">
          {canComplete && (
            <Button size="sm" variant="secondary" onClick={() => setCompleting(true)} aria-label={t('completeOne', { title: task.title })}>
              <Check className="size-4" aria-hidden />
              {t('complete')}
            </Button>
          )}
          {manage && open && (
            <Menu>
              <MenuTrigger asChild>
                <Button size="sm" variant="ghost" className="w-8 px-0!" aria-label={t('actions')}>
                  <Ellipsis className="size-4" aria-hidden />
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuItem icon={<Pencil />} onSelect={() => setEditing(true)}>
                  {t('edit')}
                </MenuItem>
                <MenuItem danger icon={<Ban />} onSelect={cancel}>
                  {t('cancel')}
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      )}
      {completing && <CompleteDialog task={task} onClose={() => setCompleting(false)} />}
      {editing && <TaskDialog open onOpenChange={setEditing} task={task} />}
      {dialog}
    </li>
  );
}

function CompleteDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const t = useTranslations('tasks');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post(`/tasks/${task.id}/complete`, { note: note.trim() || null });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      // Görüşmeye bağlı görev görüşmeyi de kapatır.
      if (task.ref?.type === 'CALL') void qc.invalidateQueries({ queryKey: ['calls'] });
      toast.success(t('completed'));
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={<Check />}
      title={t('complete')}
      description={task.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {t('complete')}
          </Button>
        </>
      }
    >
      <Field label={t('field.result')}>
        {(fid, dd) => <Textarea id={fid} aria-describedby={dd} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('field.resultPlaceholder')} autoFocus />}
      </Field>
    </Dialog>
  );
}

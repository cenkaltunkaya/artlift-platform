'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CornerUpLeft, ListChecks, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/field';
import { patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import type { Task, TaskSubtask } from '@/lib/tasks';

/**
 * Alt görevler (24.12.2026, Cenk): görev penceresinde "Alt görev ekle" ile başlık + açıklama, istediğiniz kadar. Her
 * birinin kendi çentiği var; üst görev tamamlanınca açık alt görevler de tamamlanır. Kişi üst görevden gelir.
 * Ekleme, silme ve "Ayrı görev yap" görev yöneticisinde; çentik atanan kişide de.
 */
export function TaskSubtasks({ task, manage, canTick }: { task: Task; manage: boolean; canTick: boolean }) {
  const t = useTranslations('tasks');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [withNote, setWithNote] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['tasks'] });
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const add = () => {
    const v = title.trim();
    if (!v) return;
    void run('add', async () => {
      await post('/tasks', { title: v, note: note.trim() || null, assigneeId: task.assignee.id, dueAt: null, parentId: task.id });
      setTitle('');
      setNote('');
      setWithNote(false);
    });
  };
  const toggle = (s: TaskSubtask) => run(s.id, () => post(`/tasks/${s.id}/${s.status === 'DONE' ? 'reopen' : 'complete'}`, s.status === 'DONE' ? undefined : { note: null }));
  const open = task.status === 'OPEN';
  if (!task.subtasks.length && !(manage && open)) return null;

  return (
    <section className="mt-4" aria-labelledby="subtasks-title" data-testid="task-subtasks">
      <h4 id="subtasks-title" className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-ink">
        <ListChecks className="size-4 text-muted" aria-hidden />
        {t('subtasks')}
        {task.subtasks.length > 0 && (
          <span className="font-normal text-muted">{t('subtaskCount', { done: task.subtaskCount.done, total: task.subtaskCount.total })}</span>
        )}
      </h4>
      {task.subtasks.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {task.subtasks.map((s) => {
            const done = s.status === 'DONE';
            const tickable = canTick && s.status !== 'CANCELLED';
            return (
              <li key={s.id} className="flex items-start gap-2.5 px-3 py-2" data-testid="subtask-row">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  aria-label={done ? t('reopenOne', { title: s.title }) : t('completeOne', { title: s.title })}
                  disabled={!tickable || busy === s.id}
                  onClick={() => void toggle(s)}
                  className={cn(
                    'relative mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 before:absolute before:-inset-3 before:content-[""]',
                    done ? 'border-success bg-success text-white' : 'border-muted/60 text-transparent hover:text-muted',
                  )}
                >
                  <Check className="size-3.5" strokeWidth={3} aria-hidden />
                </button>
                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm font-medium text-ink', done && 'text-muted line-through decoration-muted/60')}>{s.title}</p>
                  {s.note && <p className="mt-0.5 text-xs whitespace-pre-line text-muted">{s.note}</p>}
                </div>
                {manage && (
                  <>
                    {s.status === 'OPEN' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="w-8 px-0!"
                        aria-label={t('detachOne', { title: s.title })}
                        title={t('detach')}
                        disabled={busy === s.id}
                        onClick={() => void run(s.id, () => patch(`/tasks/${s.id}`, { version: s.version, parentId: null }))}
                      >
                        <CornerUpLeft className="size-4" aria-hidden />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-8 px-0! text-muted hover:text-danger"
                      aria-label={t('deleteOne', { title: s.title })}
                      disabled={busy === s.id}
                      onClick={() => void run(s.id, () => post(`/tasks/${s.id}/delete`, {}))}
                    >
                      <X className="size-4" aria-hidden />
                    </Button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {manage && open && (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <div className="flex items-center gap-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('subtaskAdd')} aria-label={t('subtaskAdd')} maxLength={200} enterKeyHint="done" data-testid="subtask-input" />
            <Button type="submit" size="sm" variant="secondary" loading={busy === 'add'} disabled={!title.trim()} aria-label={t('subtaskAdd')}>
              <Plus className="size-4" aria-hidden />
              {t('quickAddSave')}
            </Button>
          </div>
          {withNote ? (
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={t('subtaskNote')} aria-label={t('subtaskNote')} />
          ) : (
            <button type="button" onClick={() => setWithNote(true)} className="self-start text-xs font-medium text-brand hover:underline">
              {t('subtaskAddNote')}
            </button>
          )}
        </form>
      )}
    </section>
  );
}

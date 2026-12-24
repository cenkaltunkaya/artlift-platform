'use client';
import { TASK_FILE_MAX } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Paperclip, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { MediaLink, type MediaItem } from '@/components/ui/media-viewer';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { Task } from '@/lib/tasks';
import { thumbUrl } from '@/lib/thumb';

/**
 * Görev ekleri (24.12.2026, 3. adım): fotoğraf veya PDF, en çok 10 dosya. Dokununca görüntüleyicide açılır.
 * Ekleme: görev yöneticisi, atanan ya da görevi açan; kaldırma: görev yöneticisi ya da eki ekleyen
 * (sunucu ayrıca denetler). Kaldırılan ek silinmez, gizlenir.
 */
export function TaskFiles({ task, manage, meId }: { task: Task; manage: boolean; meId: string }) {
  const t = useTranslations('tasks.files');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const canAdd = task.status === 'OPEN' && (manage || task.assignee.id === meId) && task.files.length < TASK_FILE_MAX;
  const url = (id: string) => `/api/v1/tasks/${task.id}/files/${id}`;
  const items: MediaItem[] = task.files.map((f) => ({ url: url(f.id), label: f.name, kind: f.mime.startsWith('image/') ? 'image' : 'file' }));

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    const fd = new FormData();
    for (const f of Array.from(list)) fd.append('files', f);
    setBusy(true);
    try {
      await api(`/tasks/${task.id}/files`, { method: 'POST', form: fd });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(t('added'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = (id: string, name: string) =>
    confirm({
      title: t('removeTitle'),
      description: t('removeText', { name }),
      confirmLabel: t('remove'),
      danger: true,
      run: async () => {
        try {
          await api(`/tasks/${task.id}/files/${id}/remove`, { method: 'POST' });
          void qc.invalidateQueries({ queryKey: ['tasks'] });
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });

  if (!task.files.length && !canAdd) return null;
  return (
    <section className="mt-3" aria-label={t('title')} data-testid="task-files">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          {t('title')}
          {task.files.length > 0 && <span className="ms-1 font-normal text-muted">({task.files.length})</span>}
        </h3>
        {canAdd && (
          <>
            <Button size="sm" variant="ghost" loading={busy} onClick={() => input.current?.click()} data-testid="task-files-add">
              <Paperclip className="size-4" aria-hidden />
              {t('add')}
            </Button>
            <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => void upload(e.target.files)} data-testid="task-files-input" />
          </>
        )}
      </div>
      {task.files.length > 0 ? (
        <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {task.files.map((f, i) => (
            <li key={f.id} className="relative">
              <MediaLink items={items} index={i} className="block aspect-square overflow-hidden rounded-lg border border-line bg-canvas" aria-label={f.name}>
                {f.mime.startsWith('image/') ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbUrl(url(f.id))} alt="" loading="lazy" className="size-full object-cover" />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1 p-1.5 text-center">
                    <FileText className="size-6 text-brand" aria-hidden />
                    <span className="line-clamp-2 text-[11px] break-all text-muted">{f.name}</span>
                  </span>
                )}
              </MediaLink>
              {task.status === 'OPEN' && (manage || f.createdById === meId) && (
                <button
                  type="button"
                  onClick={() => remove(f.id, f.name)}
                  aria-label={t('removeOne', { name: f.name })}
                  className="absolute end-1 top-1 grid size-6 place-items-center rounded-full bg-night/70 text-white hover:bg-night"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted">{t('empty')}</p>
      )}
      {dialog}
    </section>
  );
}

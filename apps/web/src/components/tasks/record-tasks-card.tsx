'use client';
import type { TaskRefType } from '@artlift/shared';
import { ListTodo, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { TaskRow, useTaskScope } from '@/components/tasks/task-row';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { useCan } from '@/lib/session';
import { useTaskList } from '@/lib/tasks';

const SHOWN = 5;

/**
 * Kayıt ayrıntısındaki küçük "Görevler" kartı (Ar-Ge tur 11): kaydın açık görevleri + "Görev ekle" (kayıt hazır gelir).
 * Ayrıntı sayfalarına tek satırla eklenir: `<RecordTasksCard refType="QUOTE" refId={q.id} label={q.number} />`.
 * Cari kartında `refType="CUSTOMER"`: carinin kendi görevleri ve carinin teklif/arıza/sözleşme görevleri birlikte gelir.
 * Görev izni olmayan kişide hiç görünmez.
 */
export function RecordTasksCard({ refType, refId, label }: { refType: TaskRefType; refId: string; label?: string | null }) {
  const t = useTranslations('tasks');
  const can = useCan();
  const { manage } = useTaskScope();
  const [adding, setAdding] = useState(false);
  const enabled = can('task.read');
  const params = refType === 'CUSTOMER' ? { view: 'all' as const, customerId: refId } : { view: 'all' as const, refType, refId };
  const q = useTaskList({ ...params, status: 'open', limit: SHOWN }, enabled);
  if (!enabled) return null;
  const items = q.data?.items ?? [];
  const open = q.data?.counts.open ?? 0;
  const overdue = q.data?.counts.overdue ?? 0;
  const allHref = refType === 'CUSTOMER' ? `/tasks?view=all&customerId=${refId}` : `/tasks?view=all&refType=${refType}&refId=${refId}`;
  return (
    <Card data-testid="record-tasks">
      {adding && <TaskDialog open onOpenChange={setAdding} refTo={{ type: refType, id: refId, label }} />}
      <CardHeader
        icon={<ListTodo />}
        title={t('cardTitle')}
        summary={q.data ? (overdue ? t('cardOverdue', { count: overdue }) : open ? t('cardOpen', { count: open }) : t('cardEmpty')) : undefined}
        actions={
          manage && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {q.data && !items.length ? (
        <p className="px-5 py-4 text-sm text-muted">{t('cardEmptyHint')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((task) => (
              <TaskRow key={task.id} task={task} hideRef={refType !== 'CUSTOMER'} compact />
            ))}
          </ul>
          {q.data && (q.data.hasMore || open > items.length) && (
            <div className="border-t border-line px-5 py-3">
              <Link href={allHref} className="tap-44 text-sm font-medium text-brand hover:underline">
                {t('cardAll', { count: open })}
              </Link>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

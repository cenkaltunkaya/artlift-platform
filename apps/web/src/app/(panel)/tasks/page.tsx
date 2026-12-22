'use client';
import { TASK_REF_TYPES, type TaskRefType, type TaskView } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ListTodo, PhoneCall, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { TaskRow, useTaskScope } from '@/components/tasks/task-row';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { CallNoteList } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/session';
import { useTaskList, type TaskListParams } from '@/lib/tasks';

type Filter = 'open' | 'overdue' | 'done' | 'cancelled';
const FILTERS: Filter[] = ['open', 'overdue', 'done', 'cancelled'];

/**
 * Görevler (Ar-Ge tur 11): Bana atanan / Benim açtıklarım / Tümü; Açık / Geciken / Tamamlanan / İptal.
 * Kapsamı "kendi işleri" olan kişi (teknisyen) yalnız kendisine atananları görür. Adres: ?view=, ?status=, kayıt süzgeci
 * ?refType=&refId= ya da ?customerId= (ayrıntı kartındaki "Tüm görevler").
 */
export default function TasksPage() {
  const t = useTranslations('tasks');
  const can = useCan();
  const { scoped, manage } = useTaskScope();
  const [view, setView] = useState<TaskView>('mine');
  const [filter, setFilter] = useState<Filter>('open');
  const [record, setRecord] = useState<Pick<TaskListParams, 'refType' | 'refId' | 'customerId'> | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const v = p.get('view');
    if (v === 'mine' || v === 'created' || v === 'all') setView(v);
    const s = p.get('status');
    if (s && (FILTERS as string[]).includes(s)) setFilter(s as Filter);
    const refType = p.get('refType');
    const refId = p.get('refId');
    const customerId = p.get('customerId');
    if (refType && refId && (TASK_REF_TYPES as readonly string[]).includes(refType)) setRecord({ refType: refType as TaskRefType, refId });
    else if (customerId) setRecord({ customerId });
    if (p.get('new') === '1') setAdding(true);
  }, []);

  const shownView: TaskView = scoped ? 'mine' : view;
  const params: TaskListParams = {
    view: shownView,
    status: filter === 'overdue' ? 'open' : filter,
    ...(filter === 'overdue' ? { due: 'overdue' as const } : {}),
    ...(record ?? {}),
    limit: 200,
  };
  const list = useTaskList(params);
  const items = list.data?.items ?? [];
  const counts = list.data?.counts;
  // Görüşme notlarıyla tek kavram: "Geri dönülecek" görüşmeler kendi sayfasında; burada sayısı ve bağlantısı durur.
  const callbacks = useQuery({
    queryKey: ['calls', 'open-count'],
    queryFn: () => api<CallNoteList>('/calls?status=open&limit=1'),
    enabled: can('call.read') && !scoped,
    staleTime: 60_000,
  });
  const openCallbacks = callbacks.data?.openCount ?? 0;
  const views: TaskView[] = scoped ? ['mine'] : ['mine', 'created', 'all'];

  return (
    <div>
      {adding && manage && <TaskDialog open onOpenChange={setAdding} />}
      <PageHeader
        icon={<ListTodo />}
        title={t('title')}
        description={scoped ? t('descriptionScoped') : t('description')}
        stats={
          counts
            ? [
                { key: 'open', label: t('stat.open'), value: counts.open, active: filter === 'open', onClick: () => setFilter('open') },
                { key: 'overdue', label: t('stat.overdue'), value: counts.overdue, tone: counts.overdue ? 'danger' : 'neutral', active: filter === 'overdue', onClick: () => setFilter('overdue') },
              ]
            : undefined
        }
        actions={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {openCallbacks > 0 && (
        <Link
          href="/calls?status=open"
          data-testid="tasks-callbacks"
          className="mb-4 flex items-center gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-sm text-warning hover:underline"
        >
          <PhoneCall className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{t('callbacks', { count: openCallbacks })}</span>
          <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
        </Link>
      )}
      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3">
          {views.length > 1 && (
            <div role="tablist" aria-label={t('viewLabel')} className="inline-flex self-start rounded-lg border border-line p-0.5">
              {views.map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={shownView === v}
                  onClick={() => setView(v)}
                  className={cn('h-9 rounded-md px-3 text-sm font-medium', shownView === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
                >
                  {t(`view.${v}`)}
                </button>
              ))}
            </div>
          )}
          <div role="group" aria-label={t('filterLabel')} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  'h-8 shrink-0 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
                  filter === f ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {t(`filter.${f}`)}
              </button>
            ))}
            {record && (
              <button type="button" onClick={() => setRecord(null)} className="h-8 shrink-0 rounded-full border border-brand bg-brand-soft px-3 text-[13px] font-medium whitespace-nowrap text-brand-strong">
                {t('recordFilterClear')}
              </button>
            )}
          </div>
        </div>
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : list.error ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => void list.refetch()} />
        ) : !items.length ? (
          <EmptyState icon={<ListTodo />} title={t(`empty.${filter}`)} description={filter === 'open' && manage ? t('emptyHint') : undefined} />
        ) : (
          <>
            <ul className="divide-y divide-line" data-testid="task-list">
              {items.map((task) => (
                <TaskRow key={task.id} task={task} />
              ))}
            </ul>
            {list.data?.hasMore && <p className="border-t border-line px-4 py-3 text-sm text-muted">{t('more')}</p>}
          </>
        )}
      </Card>
    </div>
  );
}

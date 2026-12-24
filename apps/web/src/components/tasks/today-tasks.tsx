'use client';
import { ChevronRight, ListTodo } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { TaskRow } from '@/components/tasks/task-row';
import { Card, CardHeader } from '@/components/ui/misc';
import { useCan } from '@/lib/session';
import { useTaskList } from '@/lib/tasks';

/** Ana sayfada "Bugünkü görevlerim" (Ar-Ge tur 11): kişiye atanmış geciken + bugünkü açık görevler; hiç yoksa görünmez. */
export function TodayTasks() {
  const t = useTranslations('tasks');
  const can = useCan();
  const q = useTaskList({ view: 'mine', status: 'open', due: 'today', limit: 5 }, can('task.read'));
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const total = (q.data?.counts.overdue ?? 0) + (q.data?.counts.today ?? 0);
  return (
    <section aria-labelledby="today-tasks" className="mb-6">
      <Card data-testid="today-tasks">
        <CardHeader
          icon={<ListTodo />}
          title={<span id="today-tasks">{t('todayTitle')}</span>}
          description={q.data?.counts.overdue ? t('todayOverdue', { count: q.data.counts.overdue, total }) : t('todayCount', { count: total })}
          actions={
            <Link href="/tasks?view=mine" className="inline-flex h-8 items-center gap-1 tap-44 text-sm font-medium text-brand hover:underline">
              {t('todayAll')}
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
            </Link>
          }
        />
        <ul className="divide-y divide-line">
          {items.map((task) => (
            <TaskRow key={task.id} task={task} compact />
          ))}
        </ul>
      </Card>
    </section>
  );
}

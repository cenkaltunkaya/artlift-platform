'use client';
import { SavedViews } from '@/components/saved-views';
import { istanbulDate, parseQuickTask, taskDueIso, taskGroup, TASK_DEFAULT_TIME, TASK_GROUPS, TASK_REF_TYPES, type TaskGroup, type TaskRefType, type TaskView } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, ListTodo, PhoneCall, Plus, Repeat, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { TaskDetailDialog } from '@/components/tasks/task-detail';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { TaskDndProvider } from '@/components/tasks/task-dnd';
import { TaskRow, useTaskScope } from '@/components/tasks/task-row';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { LoadError } from '@/components/ui/load-error';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import type { CallNoteList } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useCan, useMe } from '@/lib/session';
import { useTaskList, type Task, type TaskListParams } from '@/lib/tasks';
import { pickParam, useParamInUrl } from '@/lib/url-filters';

type Filter = 'open' | 'overdue' | 'done';
const VIEWS: TaskView[] = ['mine', 'created', 'all'];
const FILTERS: Filter[] = ['open', 'overdue', 'done'];

/**
 * Görevler (Ar-Ge tur 11; Todoist düzeni 24.12.2026): Bana atanan / Benim açtıklarım / Tümü; Açık / Geciken /
 * Tamamlanan. Açık görevler Gecikenler, Bugün, Yarın, Bu hafta, Daha sonra, Tarihsiz başlıklarında; Tamamlananlar
 * arşivi gün gün ve aranır. Altta hızlı ekleme (başlık yaz, Enter: size, tarihsiz). Kapsamı "kendi işleri" olan kişi
 * (teknisyen) yalnız kendisine atananları görür. Adres: ?view=, ?status=, ?task=<id> (ayrıntı açık), kayıt süzgeci
 * ?refType=&refId= ya da ?customerId= (ayrıntı kartındaki "Tüm görevler"). Eski ?status=cancelled Tamamlanan açar.
 */
export default function TasksPage() {
  const t = useTranslations('tasks');
  const can = useCan();
  const { scoped, manage } = useTaskScope();
  const [view, setView] = useState<TaskView>(() => (typeof window === 'undefined' ? 'mine' : pickParam(new URLSearchParams(window.location.search), 'view', VIEWS) || 'mine'));
  const [filter, setFilter] = useState<Filter>(() => {
    if (typeof window === 'undefined') return 'open';
    const s = new URLSearchParams(window.location.search);
    return s.get('status') === 'cancelled' ? 'done' : pickParam(s, 'status', FILTERS) || 'open';
  });
  // Görünüm ve durum adreste durur: kayıtlı görünüm (urun-33) ve geri dönüşte aynı süzgeç.
  useParamInUrl('view', scoped ? 'mine' : view, 'mine');
  useParamInUrl('status', filter, 'open');
  const [record, setRecord] = useState<Pick<TaskListParams, 'refType' | 'refId' | 'customerId'> | null>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const id = p.get('task');
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setOpenId(id);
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
    ...(filter === 'done' && search.trim() ? { q: search.trim() } : {}),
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
      {openId && <OpenTask id={openId} onClose={() => setOpenId(null)} />}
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
        statsPending={list.isPending}
        actions={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      <SavedViews path="/tasks" />
      {openCallbacks > 0 && (
        <Link
          href="/calls?status=open"
          data-testid="tasks-callbacks"
          className="mb-4 flex items-center gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-sm text-warning hover:underline"
        >
          <PhoneCall className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{t('callbacks', { count: openCallbacks })}</span>
          <ChevronRight className="size-4 shrink-0" aria-hidden />
        </Link>
      )}
      <Card>
        <ListBar className="flex flex-col gap-3 border-b border-line p-3">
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
                  'h-8 shrink-0 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors',
                  filter === f ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {t(`filter.${f}`)}
              </button>
            ))}
            {filter === 'done' && (
              <div className="relative ms-auto min-w-40 flex-1 sm:max-w-64">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('searchDone')} aria-label={t('searchDone')} className="h-8 ps-8 text-sm" />
              </div>
            )}
            {record && (
              <button type="button" onClick={() => setRecord(null)} className="h-8 shrink-0 rounded-full border border-brand bg-brand-soft px-3 text-sm font-medium whitespace-nowrap text-brand-strong">
                {t('recordFilterClear')}
              </button>
            )}
          </div>
        </ListBar>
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
            <TaskDndProvider tasks={items} enabled={manage && filter !== 'done'}>
              <div data-testid="task-list">{filter === 'done' ? <DoneGroups items={items} /> : <OpenGroups items={items} />}</div>
            </TaskDndProvider>
            {manage && filter !== 'done' && items.some((x) => !x.ref && !x.subtaskCount.total) && items.length > 1 && <p className="border-t border-line px-4 py-2 text-xs text-muted">{t('dragTip')}</p>}
            {list.data?.hasMore && <p className="border-t border-line px-4 py-3 text-sm text-muted">{t('more')}</p>}
          </>
        )}
        {manage && filter !== 'done' && <QuickAdd />}
      </Card>
    </div>
  );
}

function GroupHeader({ children, tone }: { children: React.ReactNode; tone?: 'danger' }) {
  return (
    <h3 className={cn('border-y border-line bg-canvas/60 px-4 py-1.5 text-xs font-semibold tracking-wide uppercase first:border-t-0', tone === 'danger' ? 'text-danger' : 'text-muted')}>
      {children}
    </h3>
  );
}

/** Açık görevler başlıklar altında (Todoist "Yaklaşan"); sunucu sırası korunur. */
function OpenGroups({ items }: { items: Task[] }) {
  const t = useTranslations('tasks');
  const now = new Date(serverNow());
  const groups = new Map<TaskGroup, Task[]>();
  for (const task of items) {
    const g = taskGroup(task.dueAt, now, task.allDay);
    groups.set(g, [...(groups.get(g) ?? []), task]);
  }
  return (
    <>
      {TASK_GROUPS.filter((g) => groups.has(g)).map((g) => (
        <section key={g} data-testid={`task-group-${g}`}>
          <GroupHeader tone={g === 'OVERDUE' ? 'danger' : undefined}>
            {t(`group.${g}`)} <span className="font-normal">· {groups.get(g)!.length}</span>
          </GroupHeader>
          <ul className="divide-y divide-line">
            {groups.get(g)!.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Tamamlananlar arşivi: en yeni önce, gün gün (Bugün, Dün, tarih). Hiçbir zaman silinmez; çentiğe basınca geri açılır. */
function DoneGroups({ items }: { items: Task[] }) {
  const t = useTranslations('tasks');
  const d = useDate();
  const now = new Date(serverNow());
  const today = istanbulDate(now);
  const yesterday = istanbulDate(new Date(now.getTime() - 86_400_000));
  const groups = new Map<string, Task[]>();
  for (const task of items) {
    const at = task.completedAt ?? task.cancelledAt ?? task.createdAt;
    const day = istanbulDate(new Date(at));
    groups.set(day, [...(groups.get(day) ?? []), task]);
  }
  return (
    <>
      {[...groups.entries()].map(([day, rows]) => (
        <section key={day}>
          <GroupHeader>{day === today ? t('group.TODAY') : day === yesterday ? t('group.YESTERDAY') : d.longDate(`${day}T12:00:00+03:00`)}</GroupHeader>
          <ul className="divide-y divide-line">
            {rows.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Altta hızlı ekleme: başlığı yaz, Enter. Görev size ve tarihsiz açılır; ayrıntı için "Ayrıntılı ekle". */
function QuickAdd() {
  const t = useTranslations('tasks');
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(false);
  const d = useDate();
  // "yarın 14:00", "her pazartesi", "5 ocak" gibi ifadeler tanınır, başlıktan çıkarılır (3. adım, 24.12.2026).
  const parsed = title.trim() ? parseQuickTask(title, new Date(serverNow())) : null;
  const save = async () => {
    const v = title.trim();
    if (!v || busy || !parsed) return;
    setBusy(true);
    try {
      const dueAt = parsed.date ? taskDueIso(parsed.date, parsed.time ?? TASK_DEFAULT_TIME) : null;
      await post('/tasks', { title: parsed.title, assigneeId: me.user.id, dueAt, allDay: !!parsed.date && !parsed.time, recurrence: parsed.date ? parsed.recurrence : null });
      setTitle('');
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(t('created'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Plus className="size-5 shrink-0 text-brand" aria-hidden />
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t('quickAdd')}
        aria-label={t('quickAdd')}
        maxLength={200}
        enterKeyHint="done"
        className="h-10 min-w-0 flex-1 border-transparent bg-transparent px-1 shadow-none focus:border-line"
        data-testid="task-quick-add"
      />
      {title.trim() ? (
        <Button size="sm" type="submit" loading={busy}>
          {t('quickAddSave')}
        </Button>
      ) : (
        <Button size="sm" type="button" variant="ghost" onClick={() => setDetail(true)}>
          {t('quickAddMore')}
        </Button>
      )}
      {detail && <TaskDialog open onOpenChange={setDetail} />}
      {parsed && parsed.matched.length > 0 && (
        <div className="flex basis-full flex-wrap items-center gap-1.5 ps-7 text-xs" data-testid="task-quick-parsed" aria-live="polite">
          {parsed.date && (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand">
              <CalendarDays className="size-3.5" aria-hidden />
              {parsed.time ? d.dateTime(taskDueIso(parsed.date, parsed.time)) : `${d.date(taskDueIso(parsed.date, TASK_DEFAULT_TIME))} · ${t('allDay')}`}
            </span>
          )}
          {parsed.recurrence && (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 font-medium text-brand">
              <Repeat className="size-3.5" aria-hidden />
              {t(`recurrence.${parsed.recurrence}`)}
            </span>
          )}
          <span className="text-muted">{t('quickParsedTitle', { title: parsed.title })}</span>
        </div>
      )}
    </form>
  );
}

/** ?task=<id> ile gelen görevin ayrıntısı (Silinenler, bildirim). */
function OpenTask({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['tasks', 'one', id], queryFn: () => api<Task>(`/tasks/${id}`) });
  if (!q.data) return null;
  return <TaskDetailDialog task={q.data} onClose={onClose} />;
}

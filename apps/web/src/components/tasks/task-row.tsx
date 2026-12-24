'use client';
import { addDays, istanbulDate, taskDueIso, taskGroup, taskSnoozeOptions, TASK_DEFAULT_TIME, type TaskGroup, type TaskPriority } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Check, Ellipsis, ListChecks, Paperclip, Pencil, Repeat, RotateCcw, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { TaskDetailDialog } from '@/components/tasks/task-detail';
import { useTaskDnd } from '@/components/tasks/task-dnd';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { Badge } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { serverNow } from '@/lib/server-clock';
import { useCan, useMe } from '@/lib/session';
import { taskRefHref, type Task } from '@/lib/tasks';

/** Kapsamı "kendi işleri" olan kişi (hazır Teknisyen): yalnız kendi görevleri, açma/düzenleme/silme yok. */
export function useTaskScope() {
  const me = useMe();
  const can = useCan();
  const scoped = me.dataScope === 'ASSIGNED' && !me.isOwner;
  return { scoped, manage: can('task.manage') && !scoped, meId: me.user.id };
}

/** Çentiğin çerçeve rengi önceliğe göre (Todoist düzeni): Çok acil koyu kırmızı, Acil turuncu, Önemli mavi, Normal gri. */
const PRIORITY_RING: Record<TaskPriority, string> = {
  VERY_URGENT: 'border-prio-critical text-prio-critical',
  URGENT: 'border-prio-urgent text-prio-urgent',
  IMPORTANT: 'border-prio-important text-prio-important',
  NORMAL: 'border-muted/60 text-muted',
};

/**
 * Görev işlemleri (çentik, Geri al, ertele, sil) tek yerde: satır, ayrıntı penceresi ve menü aynısını kullanır.
 * Tamamla/Geri aç/Ertele atanan kişide ve görev yöneticisinde; Düzenle/Sil yalnız görev yöneticisinde.
 */
export function useTaskActions(task: Task) {
  const t = useTranslations('tasks');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const { confirm, dialog } = useConfirm();
  const { manage, meId } = useTaskScope();
  const open = task.status === 'OPEN';
  const mine = manage || task.assignee.id === meId;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] });
    // Görüşmeye bağlı görev görüşmeyi de kapatır.
    if (task.ref?.type === 'CALL') void qc.invalidateQueries({ queryKey: ['calls'] });
  };
  const reopen = async () => {
    try {
      await post(`/tasks/${task.id}/reopen`);
      refresh();
      toast.success(t('reopened'));
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const complete = async () => {
    try {
      const r = await post<{ next: { dueAt: string } | null }>(`/tasks/${task.id}/complete`, { note: null });
      refresh();
      const msg = r?.next ? t('completedNextToast', { title: task.title, when: d.dateTime(r.next.dueAt) }) : t('completedToast', { title: task.title });
      toast.success(msg, { action: { label: t('undo'), onClick: () => void reopen() }, duration: 6000 });
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    }
  };
  const snooze = async (dueAt: string, allDay = false) => {
    try {
      await post(`/tasks/${task.id}/snooze`, { dueAt, allDay });
      refresh();
      toast.success(t('snoozed'));
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    }
  };
  const remove = (after?: () => void) =>
    confirm({
      title: t('deleteTitle'),
      description: t('deleteText'),
      confirmLabel: t('delete'),
      danger: true,
      run: async () => {
        try {
          await post(`/tasks/${task.id}/delete`, {});
          refresh();
          toast.success(t('deleted'));
          after?.();
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  return {
    canComplete: open && mine,
    canReopen: task.status === 'DONE' && mine,
    canSnooze: open && mine,
    canEdit: open && manage,
    canDelete: manage && !task.deletedAt,
    complete,
    reopen,
    snooze,
    remove,
    dialog,
  };
}

/** Satırın başındaki yuvarlak çentik. Basınca tamamlanır (Geri al çıkar); tamamlanmışta basınca geri açılır. */
export function TaskCheck({ task, actions, onDone }: { task: Task; actions: ReturnType<typeof useTaskActions>; onDone?: () => void }) {
  const t = useTranslations('tasks');
  const [busy, setBusy] = useState(false);
  const done = task.status === 'DONE';
  const cancelled = task.status === 'CANCELLED';
  const enabled = done ? actions.canReopen : actions.canComplete;
  const [ticked, setTicked] = useState(false);
  const click = async () => {
    if (!enabled || busy) return;
    setBusy(true);
    if (done) await actions.reopen();
    else {
      setTicked(true);
      const ok = await actions.complete();
      if (ok) onDone?.();
      else setTicked(false);
    }
    setBusy(false);
  };
  const filled = done || ticked;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={filled}
      aria-disabled={!enabled}
      aria-label={done ? t('reopenOne', { title: task.title }) : t('completeOne', { title: task.title })}
      data-testid="task-check"
      onClick={(e) => {
        e.stopPropagation();
        void click();
      }}
      className={cn(
        'group/check relative flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
        // Dokunma alanı 44 piksel; görünen halka 24 piksel.
        'before:absolute before:-inset-3 before:content-[""]',
        cancelled ? 'border-line text-muted' : filled ? 'border-success bg-success text-white' : PRIORITY_RING[task.priority],
        !enabled && !filled && 'cursor-default opacity-60',
      )}
    >
      <Check
        className={cn('size-3 transition-opacity', filled ? 'opacity-100' : enabled ? 'opacity-0 group-hover/check:opacity-70' : 'opacity-0')}
        strokeWidth={3}
        aria-hidden
      />
    </button>
  );
}

/** Menü içeriği (üç nokta ve basılı tutma aynı). */
export function TaskMenuItems({ task, actions, onDetail, onEdit, onPickDate }: { task: Task; actions: ReturnType<typeof useTaskActions>; onDetail?: () => void; onEdit: () => void; onPickDate: () => void }) {
  const t = useTranslations('tasks');
  const options = taskSnoozeOptions(new Date(serverNow()));
  return (
    <>
      {actions.canComplete && (
        <MenuItem icon={<Check />} onSelect={() => void actions.complete()}>
          {t('complete')}
        </MenuItem>
      )}
      {actions.canReopen && (
        <MenuItem icon={<RotateCcw />} onSelect={() => void actions.reopen()}>
          {t('reopen')}
        </MenuItem>
      )}
      {actions.canSnooze && (
        <>
          <MenuSeparator />
          <MenuLabel>{t('snooze')}</MenuLabel>
          {options.map((o) => (
            <MenuItem key={o.key} icon={<AlarmClock />} onSelect={() => void actions.snooze(o.dueAt)}>
              {t(`snoozeOption.${o.key}`)}
            </MenuItem>
          ))}
          <MenuItem icon={<AlarmClock />} onSelect={onPickDate}>
            {t('snoozeOption.PICK')}
          </MenuItem>
        </>
      )}
      {(actions.canEdit || actions.canDelete || onDetail) && <MenuSeparator />}
      {onDetail && (
        <MenuItem icon={<Ellipsis />} onSelect={onDetail}>
          {t('details')}
        </MenuItem>
      )}
      {actions.canEdit && (
        <MenuItem icon={<Pencil />} onSelect={onEdit}>
          {t('edit')}
        </MenuItem>
      )}
      {actions.canDelete && (
        <MenuItem danger icon={<Trash2 />} onSelect={() => actions.remove()}>
          {t('delete')}
        </MenuItem>
      )}
    </>
  );
}

/** "Tarih seç" ile erteleme: gün + isteğe bağlı saat (Türkiye saati; saat boşsa saatsiz görev). */
export function SnoozeDialog({ task, onClose, onSnooze }: { task: Task; onClose: () => void; onSnooze: (dueAt: string, allDay?: boolean) => Promise<boolean> }) {
  const t = useTranslations('tasks');
  const tc = useTranslations('common');
  const today = istanbulDate(new Date(serverNow()));
  const [date, setDate] = useState(addDays(today, 1));
  const [time, setTime] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!date) return;
    setBusy(true);
    const ok = await onSnooze(taskDueIso(date, time || TASK_DEFAULT_TIME), !time);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={<AlarmClock />}
      title={t('snooze')}
      description={task.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save} disabled={!date}>
            {t('snooze')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('field.date')}>{(id, dd) => <Input id={id} aria-describedby={dd} type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label={t('field.time')} hint={t('field.timeHint')}>
          {(id, dd) => <Input id={id} aria-describedby={dd} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

/** Kısa bilgi satırı: son zaman (gecikti kırmızı), kime, bağlı kayıt / cari. */
export function TaskMeta({ task, hideRef }: { task: Task; hideRef?: boolean }) {
  const t = useTranslations('tasks');
  const locale = useLocale();
  const d = useDate();
  const can = useCan();
  const { meId } = useTaskScope();
  const refHref = taskRefHref(task.ref, can);
  const refText = task.ref ? [t(`refType.${task.ref.type}`), task.ref.label].filter(Boolean).join(' · ') : null;
  const parts: ReactNode[] = [];
  // Telefonda soldaki saat bloğu yok (Cenk 24.12): saat bu satırda, öncelik yazısı gibi renkli ve kalın.
  const hasInlineTime = task.status === 'OPEN' && !!task.dueAt;
  if (task.status === 'OPEN' && task.dueAt) {
    const g = taskGroup(task.dueAt, new Date(serverNow()), task.allDay);
    const day = dayLabel(t, g, task.dueAt, locale);
    parts.push(
      <span key="time" className={cn('font-bold sm:hidden', g === 'OVERDUE' || g === 'TODAY' ? 'text-danger' : 'text-ink')} data-testid="task-time-inline">
        {task.allDay ? day : `${day} ${hhmm(task.dueAt)}`}
      </span>,
    );
  }
  if (task.priority !== 'NORMAL' && task.status === 'OPEN')
    parts.push(
      <span key="prio" className={cn('font-semibold', PRIORITY_TEXT_CLASS[task.priority])}>
        {t(`priority.${task.priority}`)}
      </span>,
    );
  // Saat ve gün soldaki saat bloğunda; burada tarih yalnız tamamlanmışta (kim tamamladı) ya da uzak tarihte.
  if (task.status === 'DONE' && task.completedAt) parts.push(<span key="done">{t('doneBy', { name: task.completedByName ?? '', when: d.dateTime(task.completedAt) })}</span>);
  parts.push(<span key="to">{task.assignee.id === meId ? t('toMe') : t('to', { name: task.assignee.name ?? '' })}</span>);
  if (task.subtaskCount.total > 0)
    parts.push(
      <span key="subs" className="inline-flex items-center gap-1" data-testid="task-subtask-count">
        <ListChecks className="inline size-3.5" aria-hidden />
        {t('subtaskCount', { done: task.subtaskCount.done, total: task.subtaskCount.total })}
      </span>,
    );
  if (task.recurrence && task.status === 'OPEN')
    parts.push(
      <span key="rec" className="inline-flex items-center gap-1" data-testid="task-recurrence-badge">
        <Repeat className="inline size-3.5" aria-hidden />
        {t(`recurrence.${task.recurrence}`)}
      </span>,
    );
  if (task.files.length > 0)
    parts.push(
      <span key="files" className="inline-flex items-center gap-1" aria-label={t('files.count', { count: task.files.length })}>
        <Paperclip className="inline size-3.5" aria-hidden />
        {task.files.length}
      </span>,
    );
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  if (!hideRef && refText)
    parts.push(
      refHref ? (
        <Link key="ref" href={refHref} onClick={stop} className="hover:text-brand hover:underline">
          {refText}
        </Link>
      ) : (
        <span key="ref">{refText}</span>
      ),
    );
  if (!hideRef && task.customer && task.ref?.type !== 'CUSTOMER')
    parts.push(
      can('customer.read') ? (
        <Link key="cust" href={`/customers/${task.customer.id}`} onClick={stop} className="hover:text-brand hover:underline">
          {task.customer.name}
        </Link>
      ) : (
        <span key="cust">{task.customer.name}</span>
      ),
    );
  if (!task.customer && task.placeText) parts.push(<span key="place">{task.placeText}</span>);
  if (task.partner)
    parts.push(
      can('stock.read') ? (
        <Link key="partner" href={`/stock/suppliers/${task.partner.id}`} onClick={stop} className="hover:text-brand hover:underline" data-testid="task-partner">
          {task.partner.name}
        </Link>
      ) : (
        <span key="partner" data-testid="task-partner">
          {task.partner.name}
        </span>
      ),
    );
  return (
    <p className="mt-0.5 text-xs text-muted">
      {parts.map((p, i) => (
        <span key={i}>
          {/* Saat yalnız telefonda görünür; masaüstünde ardındaki ayraç da gizlenir. */}
          {i > 0 && <span className={cn(i === 1 && hasInlineTime && 'hidden max-sm:inline')}> · </span>}
          {p}
        </span>
      ))}
    </p>
  );
}

const LONG_PRESS_MS = 450;

/** Öncelik rengi: satırdaki dikey çizgi ve noktalar. Normal: ince gri. */
export const PRIORITY_BAR: Record<TaskPriority, string> = {
  VERY_URGENT: 'bg-prio-critical',
  URGENT: 'bg-prio-urgent',
  IMPORTANT: 'bg-prio-important',
  NORMAL: 'bg-line',
};

const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Istanbul' }).format(new Date(iso));
const dayShort = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(iso));

type TFn = ReturnType<typeof useTranslations<'tasks'>>;
/** Gün yazısı: Gecikti / Bugün / Yarın / "27 Ara". */
const dayLabel = (t: TFn, g: TaskGroup, iso: string, locale: string) =>
  g === 'OVERDUE' ? t('overdueShort') : g === 'TODAY' ? t('group.TODAY') : g === 'TOMORROW' ? t('group.TOMORROW') : dayShort(iso, locale);

/**
 * Masaüstünde sağda, üç noktanın solunda son zaman (Cenk 24.12): saatli görevde büyük, kalın saat ve altında gün;
 * saatsiz görevde yalnız gün; tarihsiz ve kapalı görevde boş. Sağa yaslı olduğu için saati olmayanlarda boşluk
 * düzeni bozmaz. Telefonda gizli (saat bilgi satırında).
 */
function DueSide({ task }: { task: Task }) {
  const t = useTranslations('tasks');
  const locale = useLocale();
  if (task.status !== 'OPEN' || !task.dueAt) return null;
  const g = taskGroup(task.dueAt, new Date(serverNow()), task.allDay);
  const hot = g === 'OVERDUE' || g === 'TODAY';
  const day = dayLabel(t, g, task.dueAt, locale);
  return (
    <span className="hidden shrink-0 flex-col items-end justify-center text-end sm:flex" data-testid="task-time">
      {task.allDay ? (
        <span className={cn('text-xs font-semibold tracking-wider uppercase', hot ? 'text-danger' : 'text-muted')}>{day}</span>
      ) : (
        <>
          <span className={cn('text-lg leading-6 font-bold tracking-tight tabular-nums', g === 'OVERDUE' ? 'text-danger' : 'text-ink')}>{hhmm(task.dueAt)}</span>
          <span className={cn('text-[10px] leading-3 font-semibold tracking-wider whitespace-nowrap uppercase', hot ? 'text-danger' : 'text-muted')}>{day}</span>
        </>
      )}
    </span>
  );
}

/**
 * Görev satırı (Todoist düzeni, 24.12.2026): çentik (öncelik renginde) | büyük saat + BUGÜN (telefonda yok) | başlık, alt
 * satır, kime, alt görev sayısı | son zaman (masaüstünde sağda) | üç nokta menüsü (Tamamla, Ertele, Düzenle, Sil). Satıra dokununca ayrıntı penceresi.
 * Basılı tutup (fareyle tutup) başka görevin üstüne bırakınca alt görevi olur (görevler sayfasında). `hideRef`: kayıt
 * kartında kayıt tekrar yazılmaz. `compact`: not gösterilmez.
 */
export function TaskRow({ task, hideRef, compact }: { task: Task; hideRef?: boolean; compact?: boolean }) {
  const t = useTranslations('tasks');
  const actions = useTaskActions(task);
  const dnd = useTaskDnd();
  const [menuOpen, setMenuOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number; fired: boolean }>({ timer: null, x: 0, y: 0, fired: false });
  const closed = task.status !== 'OPEN';
  const hasMenu = actions.canComplete || actions.canReopen || actions.canEdit || actions.canDelete;
  const draggable = !!dnd?.canDrag(task);
  const dropOver = dnd?.overId === task.id;
  const dragging = dnd?.dragId === task.id;
  const mouse = dnd?.mouse(task);
  const subtitle = !compact && task.note ? task.note.split('\n')[0] : null;

  const cancelPress = () => {
    if (press.current.timer) clearTimeout(press.current.timer);
    press.current.timer = null;
  };

  return (
    <li
      className={cn(
        'relative flex items-center gap-2.5 px-4 py-3 transition-[opacity,transform,background-color] duration-300',
        leaving && 'translate-x-2 opacity-0',
        dragging && 'opacity-40',
        dropOver && 'bg-brand-soft ring-2 ring-brand ring-inset',
      )}
      data-testid="task-row"
      data-task-id={task.id}
      data-task-drop={task.id}
      data-priority={task.priority}
      {...(mouse ?? {})}
      draggable={mouse?.draggable}
    >
      <TaskCheck task={task} actions={actions} onDone={() => setLeaving(true)} />
      <button
        type="button"
        data-testid="task-open"
        className="flex min-w-0 flex-1 items-stretch gap-2.5 text-start select-none [-webkit-touch-callout:none]"
        onTouchStart={(e) => {
          if (!draggable) return;
          const p = e.touches[0]!;
          press.current = {
            x: p.clientX,
            y: p.clientY,
            fired: false,
            timer: setTimeout(() => {
              press.current.fired = true;
              if ('vibrate' in navigator) navigator.vibrate?.(10);
              dnd?.startTouch(task, press.current.x, press.current.y, task.title);
            }, LONG_PRESS_MS),
          };
        }}
        onTouchMove={(e) => {
          const p = e.touches[0];
          if (p && (Math.abs(p.clientX - press.current.x) > 8 || Math.abs(p.clientY - press.current.y) > 8)) cancelPress();
        }}
        onTouchEnd={cancelPress}
        onTouchCancel={cancelPress}
        onContextMenu={(e) => {
          // Telefonda basılı tutma sürüklemeye ayrıldı; sistem menüsü çıkmasın. Masaüstünde sağ tık işlem menüsünü açar.
          e.preventDefault();
          if (hasMenu && window.matchMedia('(pointer: fine)').matches) setMenuOpen(true);
        }}
        onClick={() => {
          if (press.current.fired) {
            press.current.fired = false;
            return;
          }
          setDetail(true);
        }}
      >
        <span className="min-w-0 flex-1 self-center">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* Telefonda başlık tek satır (Cenk 24.12): tamamı ayrıntı penceresinde. */}
            <span className={cn('min-w-0 max-w-full truncate text-[15px] font-semibold text-ink sm:whitespace-normal', closed && 'text-muted line-through decoration-muted/60')}>{task.title}</span>
            {task.status === 'CANCELLED' && <Badge>{t('status.CANCELLED')}</Badge>}
          </span>
          {subtitle && <span className="mt-0.5 line-clamp-1 block text-sm text-muted">{subtitle}</span>}
          <TaskMeta task={task} hideRef={hideRef} />
        </span>
      </button>
      <DueSide task={task} />
      {hasMenu && (
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger asChild>
            <Button size="sm" variant="ghost" className="-me-2 w-8 px-0! sm:me-0 sm:w-10 sm:border sm:border-line" aria-label={t('actionsFor', { title: task.title })} data-testid="task-menu">
              <Ellipsis className="size-5" aria-hidden />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <TaskMenuItems task={task} actions={actions} onDetail={() => setDetail(true)} onEdit={() => setEditing(true)} onPickDate={() => setPicking(true)} />
          </MenuContent>
        </Menu>
      )}
      {detail && <TaskDetailDialog task={task} onClose={() => setDetail(false)} />}
      {editing && <TaskDialog open onOpenChange={setEditing} task={task} />}
      {picking && <SnoozeDialog task={task} onClose={() => setPicking(false)} onSnooze={actions.snooze} />}
      {actions.dialog}
    </li>
  );
}

export const PRIORITY_TEXT_CLASS: Record<TaskPriority, string> = {
  VERY_URGENT: 'text-prio-critical',
  URGENT: 'text-prio-urgent',
  IMPORTANT: 'text-prio-important',
  NORMAL: 'text-muted',
};

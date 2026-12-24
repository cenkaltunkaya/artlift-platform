import { TASK_REF_PERMISSION, type Permission, type TaskPriority, type TaskRecurrence, type TaskRefType, type TaskStatus, type TaskView } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Ar-Ge tur 11: görev (docs/01 "Ar-Ge tur 11" → "Görev:"). */
export type Task = {
  id: string;
  title: string;
  note: string | null;
  /** Boş: tarihsiz görev. */
  dueAt: string | null;
  /** Saatsiz: yalnız gün (dueAt o günün 09:00'ı). */
  allDay: boolean;
  priority: TaskPriority;
  status: TaskStatus;
  createdAt: string;
  completedAt: string | null;
  completionNote: string | null;
  cancelledAt: string | null;
  deletedAt: string | null;
  /** Alt görevse üst görevi. */
  parentId: string | null;
  subtasks: TaskSubtask[];
  subtaskCount: { done: number; total: number };
  version: number;
  overdue: boolean;
  customer: { id: string; name: string } | null;
  /** "Nerede / kimin için" serbest yazı (cari seçilmediyse). */
  placeText: string | null;
  /** Tekrar kuralı (tamamlanınca sonraki görev açılır). */
  recurrence: TaskRecurrence | null;
  files: TaskFile[];
  /** Çözüm ortağı (tedarikçi kartı) ve kişileri. */
  partner: (PartnerRef & { contacts: PartnerContact[] }) | null;
  ref: { type: TaskRefType; id: string; label: string | null } | null;
  assignee: { id: string; name: string | null };
  createdByName: string | null;
  completedByName: string | null;
};
export type TaskFile = { id: string; name: string; mime: string; size: number; createdAt: string; createdById: string };
export type PartnerRef = { id: string; name: string; phone?: string | null; kind?: string };
export type PartnerContact = { id: string; name: string; department: string; phone: string | null; email: string | null };
export type TaskSubtask = { id: string; title: string; note: string | null; status: TaskStatus; dueAt: string | null; priority: TaskPriority; version: number; completedAt: string | null };
export type TaskList = { items: Task[]; hasMore: boolean; counts: { open: number; overdue: number; today: number } };
export type TaskAssignee = { id: string; firstName: string; lastName: string };
/** Görevin bağlandığı kayıt (ayrıntı sayfasından açılınca hazır gelir). */
export type TaskRef = { type: TaskRefType; id: string; label?: string | null };

export type TaskListParams = {
  view?: TaskView;
  status?: 'open' | 'done' | 'cancelled' | 'all';
  due?: 'overdue' | 'today';
  refType?: TaskRefType;
  refId?: string;
  customerId?: string;
  q?: string;
  limit?: number;
};

export const taskListUrl = (p: TaskListParams) =>
  `/tasks?${new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]))}`;

export function useTaskList(p: TaskListParams, enabled = true) {
  return useQuery({ queryKey: ['tasks', 'list', p], queryFn: () => api<TaskList>(taskListUrl(p)), enabled });
}

/** Bağlı kaydın panel adresi; kaydı okuma izni yoksa bağlantı yok (sayfa "yetkiniz yok" derdi). */
export function taskRefHref(ref: Task['ref'], can: (p: Permission) => boolean): string | null {
  if (!ref || !can(TASK_REF_PERMISSION[ref.type])) return null;
  switch (ref.type) {
    case 'CUSTOMER':
      return `/customers/${ref.id}`;
    case 'QUOTE':
      return `/quotes/${ref.id}`;
    case 'FAULT':
      return `/faults/${ref.id}`;
    case 'CONTRACT':
      return `/contracts/${ref.id}`;
    case 'MAINTENANCE':
      return `/maintenance/${ref.id}`;
    case 'CALL':
      return '/calls?status=open';
  }
}

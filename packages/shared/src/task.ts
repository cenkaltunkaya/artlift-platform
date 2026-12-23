import { z } from 'zod';
import type { Permission } from './permissions.js';
import { istanbulDate } from './quote.js';

/**
 * Ar-Ge tur 11 — Görev ve hatırlatma (docs/01 "Ar-Ge tur 11" → "Görev:" maddeleri). Her kayda "kime, ne zaman, ne
 * yapılacak" görevi eklenir; son zaman gelince atanan kişiye bir kez bildirim gider. Görevler yalnız firma içidir.
 */

/** Görevin bağlanabildiği kayıtlar. CALL: görüşme notu ("Geri dönülecek" görüşmeyi kişiye ve saate verir). */
export const TASK_REF_TYPES = ['CUSTOMER', 'QUOTE', 'FAULT', 'CONTRACT', 'MAINTENANCE', 'CALL'] as const;
export type TaskRefType = (typeof TASK_REF_TYPES)[number];

export const TASK_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Kayda bağlı görevi açmak ve kayda göre listelemek için o kaydın modülünü okuma izni gerekir. */
export const TASK_REF_PERMISSION: Record<TaskRefType, Permission> = {
  CUSTOMER: 'customer.read',
  QUOTE: 'quote.read',
  FAULT: 'fault.read',
  CONTRACT: 'contract.read',
  MAINTENANCE: 'maintenance.read',
  CALL: 'call.read',
};

/** Zil bildirimi türü: son zaman geldi (görev başına, son zaman başına bir kez). */
export const TASK_DUE_NOTIFICATION = 'task.due';
/** Son zamanı bundan önce geçmiş görev için bildirim gönderilmez (özellik açılınca yığılma olmasın). */
export const TASK_ALERT_MAX_LATE_MS = 24 * 60 * 60_000;

export const TASK_TITLE_MAX = 200;
export const TASK_NOTE_MAX = 2000;
/** Saat yazılmazsa görev bu saatte dolar (Türkiye saati). */
export const TASK_DEFAULT_TIME = '09:00';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'errors.too_long')
    .nullish()
    .transform((v) => v || null);

const refSchema = z
  .object({ type: z.enum(TASK_REF_TYPES), id: z.uuid() })
  .nullish()
  .transform((v) => v ?? null);

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, 'errors.required').max(TASK_TITLE_MAX, 'errors.too_long'),
  note: text(TASK_NOTE_MAX),
  assigneeId: z.uuid('errors.required'),
  /** ISO an, saat dilimiyle ("2026-12-23T09:00:00+03:00"). */
  dueAt: z.iso.datetime({ offset: true, message: 'errors.invalid_date' }),
  ref: refSchema,
});
export type CreateTaskInput = z.output<typeof createTaskSchema>;

/** Düzenleme: yalnız açık görevde; bağlı kayıt değişmez. */
export const updateTaskSchema = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(1, 'errors.required').max(TASK_TITLE_MAX, 'errors.too_long').optional(),
  note: text(TASK_NOTE_MAX).optional(),
  assigneeId: z.uuid().optional(),
  dueAt: z.iso.datetime({ offset: true, message: 'errors.invalid_date' }).optional(),
});

export const completeTaskSchema = z.object({ note: text(500) });

export const TASK_VIEWS = ['mine', 'created', 'all'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

export const taskListSchema = z.object({
  /** mine: bana atanan; created: benim açtıklarım; all: tümü. */
  view: z.enum(TASK_VIEWS).default('mine'),
  status: z.enum(['open', 'done', 'cancelled', 'all']).default('open'),
  /** overdue: son zamanı geçmiş; today: bugün bitmeden (gecikenler dahil). Yalnız açık görevlerde anlamlı. */
  due: z.enum(['overdue', 'today']).optional(),
  refType: z.enum(TASK_REF_TYPES).optional(),
  refId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type TaskListQuery = z.output<typeof taskListSchema>;

/** Türkiye saatine göre bugünün sonu (yarının 00:00'ı). Türkiye 2016'dan beri sabit UTC+3. */
export function istanbulDayEnd(now: Date = new Date()): Date {
  const start = Date.parse(`${istanbulDate(now)}T00:00:00+03:00`);
  return new Date(start + 86_400_000);
}

/** Gün + saat ("2026-12-23", "14:30") → ISO an (Türkiye saati). Saat boşsa 09:00. */
export function taskDueIso(date: string, time?: string | null): string {
  return `${date}T${time && /^\d{2}:\d{2}$/.test(time) ? time : TASK_DEFAULT_TIME}:00+03:00`;
}

/** Açık görevin zaman durumu: gecikti / bugün / ileride. Kapalı görevde null. */
export function taskDueState(t: { status: TaskStatus | string; dueAt: string | Date }, now: Date = new Date()): 'OVERDUE' | 'TODAY' | 'LATER' | null {
  if (t.status !== 'OPEN') return null;
  const due = new Date(t.dueAt).getTime();
  if (due <= now.getTime()) return 'OVERDUE';
  if (due < istanbulDayEnd(now).getTime()) return 'TODAY';
  return 'LATER';
}

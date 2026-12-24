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

/**
 * Öncelik (24.12.2026, Cenk): Çok acil (koyu kırmızı), Acil (turuncu), Önemli (mavi), Normal. Satırda renkli çizgi;
 * aynı gün içinde öncelikli görevler üstte, sonra saat sırası.
 */
export const TASK_PRIORITIES = ['VERY_URGENT', 'URGENT', 'IMPORTANT', 'NORMAL'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_RANK: Record<TaskPriority, number> = { VERY_URGENT: 0, URGENT: 1, IMPORTANT: 2, NORMAL: 3 };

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
/**
 * Denetim 24.12.2026 (backend-saha-18): görev verildi / devredildi (yeni kişiye) ve göreve bağlı kayıt (arıza, teklif)
 * iptal edildi (görev açık kalır; atanan kişi haberdar olur). Uygulama bildirimi; acil değil, SMS yok.
 */
export const TASK_ASSIGNED_NOTIFICATION = 'task.assigned';
export const TASK_REF_CANCELLED_NOTIFICATION = 'task.ref_cancelled';
/** Son zamanı bundan önce geçmiş görev için bildirim gönderilmez (özellik açılınca yığılma olmasın). */
export const TASK_ALERT_MAX_LATE_MS = 24 * 60 * 60_000;

export const TASK_TITLE_MAX = 200;
export const TASK_NOTE_MAX = 2000;
export const TASK_PLACE_MAX = 200;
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
  /** ISO an, saat dilimiyle ("2026-12-23T09:00:00+03:00"). Boş: tarihsiz görev (24.12.2026). */
  dueAt: z.iso
    .datetime({ offset: true, message: 'errors.invalid_date' })
    .nullish()
    .transform((v) => v ?? null),
  priority: z.enum(TASK_PRIORITIES).default('NORMAL'),
  /** Saatsiz: yalnız gün verildi (dueAt o günün 09:00'ı olarak gönderilir). */
  allDay: z.boolean().default(false),
  ref: refSchema,
  /** "Nerede / kimin için" (24.12.2026): seçilen cari (bağlı kayıt varsa oradan gelir) ya da serbest yazı. */
  customerId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  placeText: text(TASK_PLACE_MAX),
  /** Çözüm ortağı (tedarikçi kartı). */
  partnerId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  /** Tekrar (3. adım): tarihli üst görevde; tamamlanınca sonraki görev açılır. */
  recurrence: z
    .enum(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'])
    .nullish()
    .transform((v) => v ?? null),
  /** Alt görev: üst görev (kişisi üst görevden gelir; bağlı kayıt verilmez). */
  parentId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});
export type CreateTaskInput = z.output<typeof createTaskSchema>;

/** Düzenleme: yalnız açık görevde; bağlı kayıt değişmez. */
export const updateTaskSchema = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(1, 'errors.required').max(TASK_TITLE_MAX, 'errors.too_long').optional(),
  note: text(TASK_NOTE_MAX).optional(),
  assigneeId: z.uuid().optional(),
  /** null: tarihi kaldır (tarihsiz görev). */
  dueAt: z.iso.datetime({ offset: true, message: 'errors.invalid_date' }).nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  allDay: z.boolean().optional(),
  /** Başka görevin altına taşı (sürükle-bırak) ya da null: alt görevden çıkar. */
  parentId: z.uuid().nullable().optional(),
  /** Bağlı kaydı olmayan üst görevde cari değiştirilebilir (null: kaldır). */
  customerId: z.uuid().nullable().optional(),
  placeText: text(TASK_PLACE_MAX).optional(),
  partnerId: z.uuid().nullable().optional(),
  recurrence: z.enum(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY']).nullable().optional(),
});

/** Ertele: yeni son zaman (atanan kişi de erteleyebilir). */
export const snoozeTaskSchema = z.object({ dueAt: z.iso.datetime({ offset: true, message: 'errors.invalid_date' }), allDay: z.boolean().default(false) });

export const completeTaskSchema = z.object({ note: text(500) });

export const TASK_VIEWS = ['mine', 'created', 'all'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

export const taskListSchema = z.object({
  /** mine: bana atanan; created: benim açtıklarım; all: tümü. */
  view: z.enum(TASK_VIEWS).default('mine'),
  /** done: Tamamlananlar arşivi (eski iptal edilenler de burada, "İptal" işaretiyle; 24.12.2026). */
  status: z.enum(['open', 'done', 'cancelled', 'all']).default('open'),
  /** Başlık/not içinde arama (Tamamlananlar arşivinde). */
  q: z.string().trim().max(100).optional(),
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

/** Açık görevin zaman durumu: gecikti / bugün / ileride. Kapalı ya da tarihsiz görevde null. */
export function taskDueState(t: { status: TaskStatus | string; dueAt: string | Date | null }, now: Date = new Date()): 'OVERDUE' | 'TODAY' | 'LATER' | null {
  if (t.status !== 'OPEN' || !t.dueAt) return null;
  const due = new Date(t.dueAt).getTime();
  if (due <= now.getTime()) return 'OVERDUE';
  if (due < istanbulDayEnd(now).getTime()) return 'TODAY';
  return 'LATER';
}

/** Saatsiz görevin due_at'i o günün 09:00'ı; gecikme gün sonunda (09:00 + 15 saat = 24:00). */
export const TASK_ALL_DAY_GRACE_MS = 15 * 60 * 60_000;

export const TASK_GROUPS = ['OVERDUE', 'TODAY', 'TOMORROW', 'WEEK', 'LATER', 'NO_DATE'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

/**
 * Açık görev listesinin başlığı (Todoist "Yaklaşan"): Gecikenler, Bugün, Yarın, Bu hafta (Pazar sonuna kadar), Daha
 * sonra, Tarihsiz. Türkiye saatine göre.
 */
export function taskGroup(dueAt: string | Date | null, now: Date = new Date(), allDay = false): TaskGroup {
  if (!dueAt) return 'NO_DATE';
  const due = new Date(dueAt).getTime();
  // Saatsiz görev günü bitince gecikir (09:00'da değil).
  if ((allDay ? due + TASK_ALL_DAY_GRACE_MS : due) <= now.getTime()) return 'OVERDUE';
  const todayEnd = istanbulDayEnd(now).getTime();
  if (due < todayEnd) return 'TODAY';
  if (due < todayEnd + 86_400_000) return 'TOMORROW';
  // Türkiye'de bugünün haftanın kaçıncı günü olduğu (Pazartesi 0): hafta Pazar akşamı biter.
  const dow = (new Date(todayEnd - 1 + 3 * 3_600_000).getUTCDay() + 6) % 7;
  const weekEnd = todayEnd + (6 - dow) * 86_400_000;
  if (due < weekEnd) return 'WEEK';
  return 'LATER';
}

/** Ertele kısayolları: bu akşam 18:00 (geçtiyse yok), yarın 09:00, haftaya Pazartesi 09:00. Türkiye saati. */
export function taskSnoozeOptions(now: Date = new Date()): { key: 'EVENING' | 'TOMORROW' | 'NEXT_WEEK'; dueAt: string }[] {
  const today = istanbulDate(now);
  const dayAfter = (n: number) => istanbulDate(new Date(Date.parse(`${today}T12:00:00+03:00`) + n * 86_400_000));
  const dow = (new Date(Date.parse(`${today}T12:00:00+03:00`)).getUTCDay() + 6) % 7;
  const out: { key: 'EVENING' | 'TOMORROW' | 'NEXT_WEEK'; dueAt: string }[] = [];
  const evening = taskDueIso(today, '18:00');
  if (Date.parse(evening) > now.getTime()) out.push({ key: 'EVENING', dueAt: evening });
  out.push({ key: 'TOMORROW', dueAt: taskDueIso(dayAfter(1), '09:00') });
  out.push({ key: 'NEXT_WEEK', dueAt: taskDueIso(dayAfter(7 - dow), '09:00') });
  return out;
}

const GROUP_RANK: Record<TaskGroup, number> = { OVERDUE: 0, TODAY: 1, TOMORROW: 2, WEEK: 3, LATER: 4, NO_DATE: 5 };

/**
 * Açık görev sırası (24.12.2026, Cenk): önce gün grubu (Gecikenler, Bugün, Yarın…), grup içinde öncelik (Çok acil en
 * üstte), sonra en yakın saat. Tarihsizler en sonda.
 */
export function compareOpenTasks(
  a: { dueAt: string | Date | null; priority: string; allDay?: boolean },
  b: { dueAt: string | Date | null; priority: string; allDay?: boolean },
  now: Date = new Date(),
): number {
  const g = GROUP_RANK[taskGroup(a.dueAt, now, a.allDay)] - GROUP_RANK[taskGroup(b.dueAt, now, b.allDay)];
  if (g) return g;
  const p = (TASK_PRIORITY_RANK[a.priority as TaskPriority] ?? 3) - (TASK_PRIORITY_RANK[b.priority as TaskPriority] ?? 3);
  if (p) return p;
  return (a.dueAt ? new Date(a.dueAt).getTime() : Infinity) - (b.dueAt ? new Date(b.dueAt).getTime() : Infinity);
}

import { z } from 'zod';
import { checklistSchema, type Checklist } from './maintenance.js';
import { optionalPhoneSchema } from './registry.js';

/** Arıza yönetimi (Aşama 4). */
export const FAULT_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'] as const;
export type FaultStatus = (typeof FAULT_STATUSES)[number];
/** Açık sayılan durumlar (havuz + atanmış + sahada). */
export const OPEN_FAULT_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const;

/** Asansörün çalışma durumu: son kapatılan arızada seçilir. */
export const RUN_STATES = ['WORKING', 'WAITING_PARTS', 'NOT_WORKING'] as const;
export type RunState = (typeof RUN_STATES)[number];

/** Arıza sebebi (Liftdesk'teki gibi). */
export const FAULT_CAUSES = ['USER_ERROR', 'ORDINARY', 'EXTRAORDINARY'] as const;
export type FaultCause = (typeof FAULT_CAUSES)[number];

/** Başlangıç arıza kontrol listesi: Liftdesk'teki 15 madde (09.12.2026). */
export const DEFAULT_FAULT_CHECKLIST: Checklist = [
  {
    id: 'fault',
    title: 'Arıza kontrol listesi',
    items: [
      'Kat kapısı ve kilitleri',
      'Raylar ve patenler',
      'Valf bloğunun kontrolü',
      'Paraşüt blokları',
      'Kumanda panosu',
      'Keçelerin durumu',
      'Mekanizma ayakları',
      'Makine motor grubu',
      'Hidrolik yağ seviyesi',
      'Halat gerginliği',
      'OTM kata getirici',
      'Kabin ve kat kasetleri',
      'Katta duruş mesafeleri',
      'Makine dairesi',
      'Kabin aydınlatmaları',
    ].map((title, i) => ({ id: `f-${i + 1}`, title })),
  },
];

export const faultSettingsSchema = z.object({
  checklist: checklistSchema.default(DEFAULT_FAULT_CHECKLIST),
  /** Mahsur kalma ve nöbetçisiz mesai dışı arızada SMS alacak yetkililer (personel). */
  alertUserIds: z.array(z.uuid()).max(20).default([]),
  /** Mahsur kalma: bu kadar dakika içinde üstlenilmezse SMS tekrarlanır. */
  escalationMinutes: z.coerce.number().int().min(1).max(60).default(5),
});
export type FaultSettings = z.output<typeof faultSettingsSchema>;
export const DEFAULT_FAULT_SETTINGS: FaultSettings = { checklist: DEFAULT_FAULT_CHECKLIST, alertUserIds: [], escalationMinutes: 5 };

/** Ofiste (veya sahada telefonla gelen bildirimle) arıza açma. */
export const createFaultSchema = z.object({
  elevatorId: z.uuid(),
  description: z.string().trim().min(3, 'errors.required').max(1000, 'errors.too_long'),
  reporterName: z.string().trim().max(120, 'errors.too_long').default(''),
  reporterPhone: optionalPhoneSchema,
  trapped: z.boolean().default(false),
  /** Bildirime göre asansör çalışmıyor. */
  notWorking: z.boolean().default(true),
  /** Doğrudan atama (fault.assign); boşsa havuz veya mesai dışında nöbetçi. */
  assigneeId: z.uuid().nullish(),
});

export const assignFaultSchema = z.object({ userId: z.uuid() });
export const cancelFaultSchema = z.object({ reason: z.string().trim().min(3, 'errors.reason_required').max(300, 'errors.too_long') });

/** Sahada başlatma (varış): QR/kod + konum; faultId yoksa o asansördeki arıza alınır ya da yeni açılır. */
export const arriveFaultSchema = z.object({
  code: z.string().trim().min(1).max(40),
  method: z.enum(['QR', 'MANUAL']),
  qrSkipReason: z.string().trim().max(300, 'errors.too_long').default(''),
  location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000).optional() }).nullable(),
  faultId: z.uuid().optional(),
  description: z.string().trim().max(1000, 'errors.too_long').default(''),
});

export const completeFaultSchema = z.object({
  faultyItems: z.array(z.string().max(40)).max(100).default([]),
  runState: z.enum(RUN_STATES, 'errors.required'),
  cause: z.enum(FAULT_CAUSES, 'errors.required'),
  parts: z
    .array(z.object({ name: z.string().trim().min(1, 'errors.required').max(120), quantity: z.coerce.number().positive().max(10000) }))
    .max(30)
    .default([]),
  note: z.string().trim().max(2000, 'errors.too_long').default(''),
  signerName: z.string().trim().max(120, 'errors.too_long').default(''),
  managerInformed: z.boolean().default(false),
  completedAt: z.iso.datetime({ offset: true }),
});
export type CompleteFaultInput = z.output<typeof completeFaultSchema>;

export const FAULT_TABS = ['open', 'resolved', 'all'] as const;
export const faultListSchema = z.object({
  tab: z.enum(FAULT_TABS).default('open'),
  status: z.enum(FAULT_STATUSES).optional(),
  assigneeId: z.uuid().optional(),
  elevatorId: z.uuid().optional(),
  region: z.string().trim().max(80).optional(),
  trapped: z.enum(['true']).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

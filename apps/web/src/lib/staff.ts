'use client';
import type { LeaveType, PerformancePeriod } from '@artlift/shared';
import { useEffect, useState } from 'react';
import { api } from './api';
import { createQueue, type OpMeta } from './offline-queue';
import type { StaffRef } from './types';

/**
 * Aşama 12 — personel ekranlarının ortak tipleri ve telefondaki gönderim kuyruğu.
 * Para metin olarak gelir ("1250.50"); hesap yapılmaz, yalnızca gösterilir.
 */

export type LeaveStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type LeaveEvaluation = {
  days: string;
  balance: string;
  pendingDays: string;
  remainingAfter: string;
  onCallWeeks: string[];
  sameDayOthers: number;
  warnings: string[];
};
export type LeaveRequest = {
  id: string;
  number: string;
  user: StaffRef | null;
  type: LeaveType;
  subtype: string;
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  days: string;
  status: LeaveStatus;
  note: string;
  requestedBy: StaffRef | null;
  decidedBy: StaffRef | null;
  decidedAt: string | null;
  decisionNote: string;
  onCallDecision: 'NONE' | 'HANDED_OVER' | 'LEFT_EMPTY';
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
  version: number;
  evaluation?: LeaveEvaluation | null;
};
export type LeaveBalance = {
  userId: string;
  balance: string;
  pendingDays: string;
  entries: {
    id: string;
    kind: string;
    days: string;
    effectiveOn: string;
    leaveRequestId: string | null;
    reason: string;
    createdAt: string;
  }[];
};
export type MyLeave = { balance: string; pendingDays: string; requests: LeaveRequest[] };
export type LeaveCalendar = {
  month: string;
  days: {
    date: string;
    onLeave: {
      leaveId: string;
      user: StaffRef | null;
      type: LeaveType;
      status: LeaveStatus;
      half: boolean;
    }[];
    onCall: StaffRef | null;
  }[];
};

export type AttendanceEvent = {
  id: string;
  userId: string;
  kind: 'CHECK_IN' | 'CHECK_OUT';
  at: string;
  receivedAt: string | null;
  workDate: string;
  locationMissing: boolean;
  source: 'BUTTON' | 'AUTO' | 'OFFICE';
  estimated: boolean;
  clockSkew: boolean;
  supersedesId: string | null;
  reason: string | null;
  approvedAt: string | null;
  createdBy?: StaffRef | null;
};
export type AttendanceToday = {
  date: string;
  checkedIn: boolean;
  events: AttendanceEvent[];
  /** Ana sayfa hatırlatmasının girdileri (@artlift/shared attendancePrompt). */
  prompt?: { shift: { start: string; end: string } | null; endTime: string; onLeave: boolean; startedToday: boolean; carriedOver: boolean };
};
export type TimesheetDay = {
  date: string;
  dayType: 'WORKDAY' | 'CLOSED' | 'HOLIDAY';
  checkIn: string | null;
  checkOut: string | null;
  estimated: boolean;
  workedMinutes: number;
  breakMinutes: number;
  overtimeMinutes: number;
  holidayMinutes: number;
  calloutMinutes: number;
  calloutEstimated: boolean;
  leave: LeaveType | null;
  warnings: string[];
};
export type TimesheetSummary = {
  workedMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  closedDayMinutes: number;
  holidayMinutes: number;
  calloutMinutes: number;
  leaveDays: number;
  daysOver: number;
  yearlyOvertimeMinutes?: number;
};
export type Timesheet = {
  userId: string;
  month: string;
  locked: boolean;
  lockedAt: string | null;
  days: TimesheetDay[];
  summary: TimesheetSummary;
  callouts: {
    faultId: string;
    number: string;
    start: string;
    end: string;
    minutes: number;
    estimated: boolean;
  }[];
  warnings: { code: string; weekStart?: string; minutes?: number }[];
};
export type TimesheetSummaryList = {
  month: string;
  items: { user: StaffRef; locked: boolean; summary: TimesheetSummary; warnings: Timesheet['warnings'] }[];
};

export type AdvanceStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'PAID' | 'CLOSED' | 'CANCELLED';
export type Advance = {
  id: string;
  number: string;
  user: StaffRef | null;
  amount: string;
  currency: string;
  reason: string;
  installments: number;
  status: AdvanceStatus;
  requestedBy: StaffRef | null;
  decidedBy: StaffRef | null;
  decidedAt: string | null;
  decisionNote: string;
  paidAt: string | null;
  paidOn: string | null;
  paidFromAccount?: { id: string; name: string; type: string } | null;
  firstDeductionMonth: string | null;
  plan: { month: string; amount: string }[];
  outstanding: string | null;
  createdAt: string;
  warnings?: string[];
};
export type Deductions = {
  month: string;
  total: string;
  items: {
    advanceId: string;
    number: string;
    user: StaffRef | null;
    installment: string;
    due: string;
    deducted: string;
    outstanding: string;
    status: 'PENDING' | 'DONE';
  }[];
};
export type StaffAccount = {
  userId: string;
  balance: string;
  advanceDebt: string;
  owedToStaff: string;
  otherDebt: string;
  pendingExpenses: { count: number; total: string };
  staffCash: string;
  entries: {
    id: string;
    kind: string;
    amount: string;
    entryDate: string;
    refType: string | null;
    refId: string | null;
    period: string | null;
    reason: string;
    reversed: boolean;
    createdAt: string;
  }[];
};

export type ExpenseStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type PaymentSource = 'OWN' | 'COLLECTION_CASH' | 'COMPANY_CARD';
export type Expense = {
  id: string;
  number: string;
  user: StaffRef | null;
  spentOn: string;
  category: string;
  amount: string;
  vatAmount: string | null;
  paymentSource: PaymentSource;
  cashPart: string | null;
  ownPart: string | null;
  refType: string | null;
  refId: string | null;
  fileIds: string[];
  noReceipt: boolean;
  noReceiptReason: string;
  note: string;
  status: ExpenseStatus;
  decidedBy: StaffRef | null;
  decidedAt: string | null;
  decisionNote: string;
  createdAt: string;
};

export type AssetType = 'TOOL' | 'MEASURING' | 'VEHICLE' | 'PHONE' | 'SAFETY' | 'OTHER';
export type AssetStatus = 'IN_STOCK' | 'ASSIGNED' | 'IN_REPAIR' | 'LOST' | 'SCRAPPED';
export type Assignment = {
  id: string;
  number: string;
  assetId: string;
  user: StaffRef | null;
  givenAt: string;
  givenBy: StaffRef | null;
  conditionOut: string;
  outFileIds: string[];
  signed: boolean;
  outSignerName: string;
  outSignedAt: string | null;
  returnedAt: string | null;
  receivedBy: StaffRef | null;
  conditionIn: 'OK' | 'DAMAGED' | 'LOST' | null;
  inNote: string;
  inSigned: boolean;
  inSignatureMissing: string;
  asset?: {
    id: string;
    code: string;
    name: string;
    type: AssetType;
    serial: string | null;
    plate: string | null;
    calibrationUntil?: string | null;
  };
};
export type Asset = {
  id: string;
  code: string;
  name: string;
  type: AssetType;
  serial: string | null;
  plate: string | null;
  purchasedOn: string | null;
  /** Yalnızca asset.manage yanıtında bulunur */
  value?: string | null;
  calibrationUntil: string | null;
  vehicleInspectionUntil: string | null;
  insuranceUntil: string | null;
  cascoUntil: string | null;
  status: AssetStatus;
  note: string;
  photoFileIds: string[];
  current: Assignment | null;
  history?: Assignment[];
  version: number;
};

export type StaffDocument = {
  id: string;
  userId: string;
  type: string;
  title: string;
  docNo: string;
  issuedOn: string | null;
  validUntil: string | null;
  daysLeft: number | null;
  expired: boolean;
  fileIds: string[];
  archivedAt: string | null;
  version: number;
};

export type StaffProfile = {
  hireDate: string;
  seniorityStart: string;
  jobTitle: string;
  employmentType: 'FULL_TIME' | 'PART_TIME';
  extraLeaveDays: string;
  terminatedOn: string | null;
  birthDate?: string | null;
  emergencyName?: string | null;
  emergencyPhone?: string | null;
  version: number;
};
export type StaffListRow = StaffRef & {
  phone: string;
  status: string;
  archivedAt: string | null;
  profile: StaffProfile | null;
  onLeaveToday: boolean;
  expiredDocuments: number;
  /** 24.12.2026 (ekran-masaustu-para-10): tablo sütunları; izin yoksa alan gelmez. */
  roles?: string[];
  leaveBalance?: string | null;
  pendingRequests?: number;
  openAssets?: number;
  /** urun-30: giriş bilgisi (yalnız user.read izniyle gelir). */
  account?: { lastLoginAt: string | null; totpEnabled: boolean };
};
export type StaffCard = {
  user: StaffRef & { phone: string; email: string | null; status: string; archivedAt: string | null; workStart?: string | null; workEnd?: string | null };
  profile: StaffProfile | null;
  leaveBalance: string;
  onLeaveToday: boolean;
  expiredDocuments: number;
};
export type OffboardingItem =
  | { key: 'OPEN_ASSETS'; count: number; items: { assignmentId: string; number: string; asset: string }[] }
  | { key: 'ADVANCE_DEBT' | 'OWED_TO_STAFF' | 'STAFF_CASH'; amount: string }
  | { key: 'PENDING_EXPENSES'; count: number }
  | { key: 'VEHICLE_STOCK'; depots: { id: string; name: string; lines: number }[] }
  | { key: 'OPEN_FAULTS' | 'OPEN_WORK_ORDERS'; count: number; items: { id: string; number: string }[] }
  | { key: 'ELEVATOR_RESPONSIBILITY'; count: number }
  | { key: 'FUTURE_ON_CALL'; weeks: string[] }
  | { key: 'REMAINING_LEAVE'; days: string };

/** Ayrılışta işlerin devri özeti (devralan yoksa arızalar havuza döner, diğerleri boşalır). */
export type HandoverSummary = { successorId: string | null; faults: number; workOrders: number; elevators: number; onCallWeeks: number };

export type Approvals = {
  leaves: {
    id: string;
    number: string;
    user: StaffRef | null;
    type: LeaveType;
    /** 24.12.2026 (ekran-masaustu-para-13): bu tarihlerde nöbetçi mi; aynı günlerde izinli (onaylı/bekleyen) diğer kişiler. */
    onCall?: boolean;
    othersOnLeave?: string[];
    startDate: string;
    endDate: string;
    days: string;
  }[];
  advances: {
    id: string;
    number: string;
    user: StaffRef | null;
    amount: string;
    status: AdvanceStatus;
    installments: number;
  }[];
  expenses: {
    id: string;
    number: string;
    user: StaffRef | null;
    amount: string;
    category: string;
    paymentSource: PaymentSource;
    spentOn: string;
  }[];
  estimatedCheckOuts: { id: string; user: StaffRef | null; workDate: string; at: string }[];
};

export type Metrics = Record<string, number | null>;
export type PerformanceUser = {
  user: StaffRef;
  period: PerformancePeriod;
  month: string;
  range: { from: string; to: string };
  metrics: Metrics;
  context: Metrics;
};
export type PerformanceList = {
  period: PerformancePeriod;
  month: string;
  range: { from: string; to: string };
  items: { user: StaffRef; metrics: Metrics; context: Metrics }[];
};
export type MyPerformance = {
  period: PerformancePeriod;
  month: string;
  range: { from: string; to: string };
  metrics: Metrics;
  context: Metrics;
  companyAverage: Metrics | null;
  companyAverageCount: number;
};
export type PerformanceRecords = {
  metric: string;
  items: {
    type: 'MAINTENANCE' | 'FAULT' | 'WORK_ORDER' | 'PAYMENT' | 'STOCK_MOVEMENT';
    id: string;
    number: string | null;
  }[];
};

/** Ölçütler bölümlere ayrılmış hâlde (ekranda bu sırayla). `records`: dokununca kayıt listesi açılır. */
export const METRIC_GROUPS: {
  key: string;
  metrics: { key: string; kind: 'count' | 'rate' | 'minutes' | 'hours'; records?: string }[];
}[] = [
  {
    key: 'maintenance',
    metrics: [
      { key: 'maintCompleted', kind: 'count', records: 'maintCompleted' },
      { key: 'maintAssignedRate', kind: 'rate', records: 'maintAssignedDone' },
      { key: 'maintAvgMinutes', kind: 'minutes' },
      { key: 'maintShort', kind: 'count', records: 'maintShort' },
      { key: 'maintUnsignedRate', kind: 'rate', records: 'maintUnsigned' },
      { key: 'maintQrSkipRate', kind: 'rate', records: 'maintQrSkipped' },
      { key: 'maintFarRate', kind: 'rate', records: 'maintFar' },
      { key: 'maintEndOfMonthRate', kind: 'rate', records: 'maintEndOfMonth' },
      { key: 'maintFaultAfter7', kind: 'count', records: 'maintFaultAfter7' },
    ],
  },
  {
    key: 'fault',
    metrics: [
      { key: 'faultResolved', kind: 'count', records: 'faultResolved' },
      { key: 'faultByClaim', kind: 'count' },
      { key: 'faultByAssign', kind: 'count' },
      { key: 'faultByOnCall', kind: 'count' },
      { key: 'faultAvgClaimMinutes', kind: 'minutes' },
      { key: 'faultAvgArrivalMinutes', kind: 'minutes' },
      { key: 'faultAvgArrivalTrappedMinutes', kind: 'minutes' },
      { key: 'faultAvgOnSiteMinutes', kind: 'minutes' },
      { key: 'faultRepeat7', kind: 'count', records: 'faultRepeat7' },
      { key: 'faultRepeat30', kind: 'count', records: 'faultRepeat30' },
      { key: 'faultNotWorkingRate', kind: 'rate', records: 'faultNotWorking' },
      { key: 'faultUnsignedRate', kind: 'rate', records: 'faultUnsigned' },
      { key: 'faultQrSkipRate', kind: 'rate', records: 'faultQrSkipped' },
      { key: 'faultFarRate', kind: 'rate', records: 'faultFar' },
    ],
  },
  {
    key: 'other',
    metrics: [
      { key: 'onCallWeeks', kind: 'count' },
      { key: 'outOfHoursFaults', kind: 'count', records: 'outOfHoursFaults' },
      { key: 'calloutMinutes', kind: 'minutes' },
      { key: 'stepsDone', kind: 'count' },
      { key: 'overdueResponsible', kind: 'count', records: 'overdueResponsible' },
      { key: 'avgHandoverHours', kind: 'hours' },
      { key: 'handoverOverdue', kind: 'count', records: 'handoverOverdue' },
      { key: 'countDifferences', kind: 'count', records: 'countDifferences' },
      { key: 'unregisteredParts', kind: 'count', records: 'unregisteredParts' },
    ],
  },
];

/** Bir ölçüt kaydının açılacağı ekran (kişinin yetkisine göre). */
export function recordHref(r: PerformanceRecords['items'][number], office: boolean): string | null {
  switch (r.type) {
    case 'MAINTENANCE':
      return office ? `/maintenance/${r.id}` : `/field/${r.id}`;
    case 'FAULT':
      return office ? `/faults/${r.id}` : `/field/faults/${r.id}`;
    case 'WORK_ORDER':
      return office ? `/work-orders/${r.id}` : `/field/work-orders/${r.id}`;
    case 'PAYMENT':
      return office ? `/account/payments/${r.id}` : null;
    case 'STOCK_MOVEMENT':
      return office ? `/stock/movements/${r.id}` : null;
  }
}

// ---------------------------------------------------------------- Ay yardımcıları (Türkiye saati)

/** İçinde bulunulan ay "2026-12" (Türkiye saati). */
export const thisMonth = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' })
    .format(new Date())
    .slice(0, 7);
export function shiftMonth(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
/** Dakika → "7 sa 30 dk" için saat ve dakika. */
export const hm = (minutes: number) => ({ h: Math.floor(minutes / 60), m: minutes % 60 });

export const newClientId = () => crypto.randomUUID();

// ---------------------------------------------------------------- Giriş-çıkış kuyruğu (çekim yokken)

/**
 * "Günü başlat / bitir" kaydı önce telefona yazılır, sonra gönderilir. Çekim yoksa kuyrukta bekler; `clientId` sayesinde
 * tekrar gönderilse de sunucu ikinci kez yazmaz. Gönderimde `sentAt` (o anki telefon saati) eklenir: sunucu saat farkını
 * buna göre ölçer, bekleyen kaydın doğal gecikmesi "saat farkı" sayılmaz.
 */
export type AttendanceOp = {
  clientId: string;
  kind: 'CHECK_IN' | 'CHECK_OUT';
  at: string;
  location: { latitude: number; longitude: number; accuracy: number } | null;
} & OpMeta;

const ATT_EVENT = 'artlift-att-outbox';

/** Giriş-çıkış kuyruğu ("Bekleyen işlemler" bunu da listeler). */
export const attendanceOpQueue = createQueue<AttendanceOp, AttendanceEvent & { duplicate: boolean }>({
  key: 'artlift.att-outbox',
  event: ATT_EVENT,
  idOf: (o) => o.clientId,
  send: ({ clientId, kind, at, location }) =>
    api<AttendanceEvent & { duplicate: boolean }>('/attendance/events', {
      method: 'POST',
      body: { clientId, kind, at, location, sentAt: new Date().toISOString() },
    }),
});

export const attendanceQueue = (): AttendanceOp[] => attendanceOpQueue.list();

export async function recordAttendance(
  op: AttendanceOp,
): Promise<{ queued: boolean; event?: AttendanceEvent }> {
  const r = await attendanceOpQueue.submit(op);
  return r.queued ? { queued: true } : { queued: false, event: r.result };
}

/** Sunucunun reddettiği kayıt silinmez; "Bekleyen işlemler"de sebebiyle kalır. */
export async function flushAttendance(): Promise<number> {
  return (await attendanceOpQueue.flush()).sent.length;
}

export function useAttendanceQueue(): AttendanceOp[] {
  const [list, setList] = useState<AttendanceOp[]>([]);
  useEffect(() => {
    const update = () => setList(attendanceQueue());
    update();
    window.addEventListener(ATT_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(ATT_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

// ---------------------------------------------------------------- Harcama kuyruğu

/** Harcama formu: telefonda taslak olarak durur; çekim yoksa kuyrukta bekler (fiş fotoğrafı dahil). */
export type ExpenseDraft = {
  clientId: string;
  spentOn: string;
  category: string;
  amount: string;
  paymentSource: PaymentSource | '';
  noReceiptReason: string;
  note: string;
  photos: string[];
};
export type ExpenseOp = {
  clientId: string;
  data: Record<string, unknown>;
  photos: string[];
  label: string;
  createdAt: string;
} & OpMeta;

const EXP_EVENT = 'artlift-exp-outbox';
const EXP_DRAFT = 'artlift.exp-draft';

async function sendExpense(op: ExpenseOp) {
  const form = new FormData();
  form.append('data', JSON.stringify({ ...op.data, clientId: op.clientId }));
  for (const [i, p] of op.photos.entries())
    form.append('photos', await (await fetch(p)).blob(), `fis-${i + 1}.jpg`);
  return api<Expense & { duplicate: boolean }>('/expenses', { method: 'POST', form });
}

/** Harcama kuyruğu ("Bekleyen işlemler" bunu da listeler). */
export const expenseOpQueue = createQueue<ExpenseOp, Expense & { duplicate: boolean }>({
  key: 'artlift.exp-outbox',
  event: EXP_EVENT,
  idOf: (o) => o.clientId,
  send: sendExpense,
});

export const expenseQueue = (): ExpenseOp[] => expenseOpQueue.list();

export async function submitExpense(
  op: Omit<ExpenseOp, 'createdAt'>,
): Promise<{ queued: boolean; expense?: Expense }> {
  const r = await expenseOpQueue.submit({ ...op, createdAt: new Date().toISOString() });
  return r.queued ? { queued: true } : { queued: false, expense: r.result };
}

/** Sunucunun reddettiği harcama silinmez; "Bekleyen işlemler"de sebebiyle kalır. */
export async function flushExpenses(): Promise<number> {
  return (await expenseOpQueue.flush()).sent.length;
}

export function useExpenseQueue(): ExpenseOp[] {
  const [list, setList] = useState<ExpenseOp[]>([]);
  useEffect(() => {
    const update = () => setList(expenseQueue());
    update();
    window.addEventListener(EXP_EVENT, update);
    return () => window.removeEventListener(EXP_EVENT, update);
  }, []);
  return list;
}
export function loadExpenseDraft(): ExpenseDraft | null {
  try {
    const raw = localStorage.getItem(EXP_DRAFT);
    return raw ? (JSON.parse(raw) as ExpenseDraft) : null;
  } catch {
    return null;
  }
}
export function saveExpenseDraft(d: ExpenseDraft): boolean {
  try {
    localStorage.setItem(EXP_DRAFT, JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}
export const clearExpenseDraft = () => localStorage.removeItem(EXP_DRAFT);

// ---------------------------------------------------------------- Zimmet imzası kuyruğu (24.12.2026)

/**
 * Zimmet teslim imzası: çekim yoksa imza telefonda bekler, çekim gelince gönderilir ("Bekleyen işlemler"de görünür).
 * Sunucu aynı `clientId` ile gelen ikinci imzayı yok sayar.
 */
export type AssetSignOp = { clientId: string; assignmentId: string; signerName: string; signature: string; label: string; createdAt: string } & OpMeta;

export const assetSignQueue = createQueue<AssetSignOp, unknown>({
  key: 'artlift.sign-outbox',
  event: 'artlift-sign-outbox',
  idOf: (o) => o.clientId,
  send: async (op) => {
    const form = new FormData();
    form.append('data', JSON.stringify({ signerName: op.signerName, clientId: op.clientId }));
    form.append('signature', await (await fetch(op.signature)).blob(), 'imza.png');
    return api(`/asset-assignments/${op.assignmentId}/sign`, { method: 'POST', form });
  },
});

export async function submitAssetSign(op: Omit<AssetSignOp, 'createdAt'>): Promise<{ queued: boolean }> {
  const r = await assetSignQueue.submit({ ...op, createdAt: new Date().toISOString() });
  return { queued: r.queued };
}

/** Sunucuya yüklenen dosyaların (fiş, imza, belge) görüntüleme adresi. */
export const fileUrl = {
  expense: (id: string, fileId: string) => `/api/v1/expenses/${id}/files/${fileId}`,
  asset: (assetId: string, fileId: string) => `/api/v1/assets/${assetId}/files/${fileId}`,
  document: (id: string, fileId: string) => `/api/v1/staff-documents/${id}/files/${fileId}`,
};

/** Kişinin sayfası: personelse (kartı görebilene) personel kartının "Giriş ve rol" sekmesi, değilse hesap sayfası. */
export const userHref = (u: { id: string; roleAssignments: { role: { side: string } }[] }, canReadStaff: boolean) =>
  canReadStaff && u.roleAssignments.some((a) => a.role.side === 'COMPANY') ? `/staff/${u.id}?tab=login` : `/users/${u.id}`;

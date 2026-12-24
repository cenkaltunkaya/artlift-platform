import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { addDays, istanbulDate, localParts, missingFixedHolidays, ONCALL_NEXT_WEEK_EMPTY_NOTIFICATION, periodOf, weekStartOf, weeksOverlapping } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AttendanceService } from './attendance.service.js';
import { AssetService } from './asset.service.js';
import { ExpenseService } from './expense.service.js';
import { LeaveService } from './leave.service.js';
import { StaffAccountService } from './staff-account.service.js';
import { dayText, fullName, remember, toDay, userRef } from './common.js';
import { noteJobError, registerJob, trackJob } from '../common/job-heartbeat.js';
import { UserPhotoService } from '../users/user-photo.service.js';

export type StaffScanResult = {
  accruals: number;
  leaveTomorrow: number;
  onCallUnresolved: number;
  documents: number;
  assets: number;
  forgot: number;
  startReminders: number;
  endReminders: number;
  autoClosed: number;
  lockReminders: number;
  deductionReminders: number;
  expenseDigests: number;
  photosPurged: number;
};

/**
 * Personel taramaları (Aşama 12; mevcut desen: saatlik setInterval + açılışta gecikme, testte kapalı — testler elle
 * çağırır). Hepsi idempotenttir (staff_reminder / leave_ledger tekil anahtarları): aynı gün tekrar çalışmak ikinci
 * bildirim veya ikinci hak yazmaz.
 */
@Injectable()
export class StaffScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Personel');
  private timer: NodeJS.Timeout | null = null;
  private reminderTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly leave: LeaveService,
    private readonly attendance: AttendanceService,
    private readonly assets: AssetService,
    private readonly expenses: ExpenseService,
    private readonly accounts: StaffAccountService,
    private readonly maintenance: MaintenanceService,
    private readonly photos: UserPhotoService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('staff', 60 * 60_000, 50_000);
    const run = () => void trackJob('staff', () => this.scan()).catch((e) => this.logger.error(e));
    setTimeout(run, 50_000).unref();
    this.timer = setInterval(run, 60 * 60_000);
    // Mesai başlat/bitir hatırlatmaları hedef saatten en geç ~5 dakika sonra gitsin diye ayrı, hafif tarama.
    registerJob('attendance_reminders', 5 * 60_000);
    this.reminderTimer = setInterval(() => void trackJob('attendance_reminders', () => this.attendanceReminders()).catch((e) => this.logger.error(e)), 5 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.reminderTimer) clearInterval(this.reminderTimer);
  }

  /**
   * 5 dakikada bir: sabah "mesaini başlatmayı unutma" ve akşam "mesaini bitirmeyi unutma" (19.12.2026). İdempotent
   * (staff_reminder): aynı kişiye aynı gün ikinci kez gitmez. Saatlik ana tarama da aynısını çağırır.
   */
  async attendanceReminders(now = new Date()) {
    const r = { startReminders: 0, endReminders: 0 };
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      try {
        r.startReminders += await this.attendance.startReminders(t.id, now);
        r.endReminders += await this.attendance.endReminders(t.id, now);
      } catch (e) {
        this.logger.error(`Firma ${t.id}: ${(e as Error).message}`);
      }
    }
    return r;
  }

  /**
   * Tüm firmalar. Gece işleri (unutulan çıkış tahmini, hak yazımı, bakım ayı açılışı) her saat; gündüz bildirimleri
   * (belge/demirbaş bitişi, yarın izne çıkacaklar, harcama özeti, ay sonu) Türkiye saatiyle 08:00'den sonra.
   */
  async scan(now = new Date()): Promise<StaffScanResult> {
    const r: StaffScanResult = { accruals: 0, leaveTomorrow: 0, onCallUnresolved: 0, documents: 0, assets: 0, forgot: 0, startReminders: 0, endReminders: 0, autoClosed: 0, lockReminders: 0, deductionReminders: 0, expenseDigests: 0, photosPurged: 0 };
    const daytime = localParts(now).minutes >= 8 * 60;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      // mimari-03: her adım ayrı korunur; biri hata verirse o firmanın kalan adımları yine çalışır ve iş "başarısız"
      // olarak işaretlenir (Sorunları tara + iş uyarısı görür).
      const step = async (name: string, fn: () => Promise<number | void>): Promise<number> => {
        try {
          return (await fn()) || 0;
        } catch (e) {
          this.logger.error(`Firma ${t.id} / ${name}: ${(e as Error).message}`);
          noteJobError(e);
          return 0;
        }
      };
      // Ay başında bakım listesi açılır: o anki bakım teknisyeni kayda yazılır (performans "atanan" ölçütü).
      await step('ensurePeriod', async () => void (await this.maintenance.ensurePeriod(t.id, periodOf(now))));
      r.accruals += await step('accrue', () => this.leave.accrue(t.id, now));
      r.autoClosed += await step('autoClose', () => this.attendance.autoClose(t.id, now));
      r.startReminders += await step('startReminders', () => this.attendance.startReminders(t.id, now));
      r.endReminders += await step('endReminders', () => this.attendance.endReminders(t.id, now));
      r.forgot += await step('forgotReminders', () => this.attendance.forgotReminders(t.id, now));
      // Gece (08.00 öncesi): arşivde 30 günü dolan kişinin ve kullanılmayan eski profil fotoğrafları diskten silinir.
      if (!daytime) {
        r.photosPurged += await step('photos', () => this.photos.purge(t.id, now));
        continue;
      }
      r.leaveTomorrow += await step('leaveTomorrow', () => this.leaveTomorrow(t.id, now));
      r.onCallUnresolved += await step('onCallUnresolved', () => this.onCallUnresolved(t.id, now));
      await step('holidayCheck', async () => void (await this.holidayCheck(t.id, now)));
      await step('onCallNextWeekEmpty', async () => void (await this.onCallNextWeekEmpty(t.id, now)));
      r.documents += await step('documents', () => this.documents(t.id, now));
      r.assets += await step('assets', () => this.assets.expiryScan(t.id, now));
      r.lockReminders += await step('lockReminder', () => this.attendance.lockReminder(t.id, now));
      r.deductionReminders += await step('deductionReminder', () => this.accounts.deductionReminder(t.id, now));
      r.expenseDigests += await step('expenseDigest', () => this.expenses.digest(t.id, now));
    }
    return r;
  }

  /**
   * İzin başlamadan 1 gün önce ofise: "Yarın X izinde; bu ay bekleyen N bakımı var". Ofis bu bakımları o ay için
   * başka teknisyene toplu devredebilir (POST /maintenance/reassign).
   */
  async leaveTomorrow(tenantId: string, now = new Date()) {
    const tomorrow = addDays(istanbulDate(now), 1);
    const period = periodOf(now);
    return this.prisma.tx(tenantId, async (tx) => {
      const leaves = await tx.leaveRequest.findMany({ where: { status: 'APPROVED', startDate: toDay(tomorrow) }, select: { id: true, userId: true, number: true, endDate: true } });
      let n = 0;
      for (const l of leaves) {
        if (!(await remember(tx, tenantId, 'LEAVE_TOMORROW', l.id, tomorrow))) continue;
        const u = await tx.user.findUniqueOrThrow({ where: { id: l.userId }, ...userRef });
        const pending = await tx.maintenance.count({ where: { period: toDay(`${period}-01`), status: { not: 'COMPLETED' }, deletedAt: null, OR: [{ reassignedAt: null, elevator: { maintenanceTechnicianId: l.userId } }, { reassignedAt: { not: null }, assignedTechnicianId: l.userId }] } });
        const office = [...new Set([...(await usersWithPermission(tx, 'leave.approve')), ...(await usersWithPermission(tx, 'maintenance.manage'))])].filter((id) => id !== l.userId);
        await notifyUsers(tx, tenantId, office, 'leave.starts_tomorrow', { leaveId: l.id, userId: l.userId, name: fullName(u), endDate: dayText(l.endDate), pendingMaintenance: pending, period });
        n++;
      }
      return n;
    });
  }

  /**
   * Denetim 24.12.2026 (backend-saha-12): aralık ayında ayar yöneticilerine BİR KEZ "gelecek yılın tatillerini kontrol
   * edin" uygulama bildirimi (SMS yok). Tatil sayılmayan sabit resmi tatiller sayılır (1 Ocak girilmezse o gün mesai içi
   * sayılır, arıza nöbetçiye gitmez); dini bayramlar her yıl elle girildiği için eksik yoksa da hatırlatılır. Dönen: 1/0.
   */
  async holidayCheck(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    if (today.slice(5, 7) !== '12') return 0;
    const year = Number(today.slice(0, 4)) + 1;
    const missing = missingFixedHolidays(year, await this.settings.workHours(tenantId));
    return this.prisma.tx(tenantId, async (tx) => {
      if (!(await remember(tx, tenantId, 'HOLIDAY_CHECK', tenantId, `${year}-01-01`))) return 0;
      const first = missing[0] ? `${missing[0].date.slice(8, 10)}.${missing[0].date.slice(5, 7)}.${year}` : '';
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'settings.manage'), 'settings.holidays_check', { year, missing: missing.length, first, url: '/settings#work-hours' });
      return 1;
    });
  }

  /**
   * Denetim 24.12.2026 (backend-saha-13): cuma gününden itibaren (cuma–pazar), gelecek haftanın nöbetçisi yoksa (hafta
   * boş ya da nöbet pasif/ayrılmış kişide kalmış) nöbeti yönetenlere BİR KEZ uygulama bildirimi. SMS yok. Dönen: 1/0.
   */
  async onCallNextWeekEmpty(tenantId: string, now = new Date()) {
    const { date, weekday } = localParts(now);
    if (weekday < 4) return 0;
    const weekStart = addDays(weekStartOf(date), 7);
    return this.prisma.tx(tenantId, async (tx) => {
      const row = await tx.onCallWeek.findFirst({ where: { weekStart: toDay(weekStart) }, select: { user: { select: { status: true, archivedAt: true } } } });
      if (row?.user && row.user.status === 'ACTIVE' && !row.user.archivedAt) return 0;
      if (!(await remember(tx, tenantId, 'ONCALL_NEXT_WEEK_EMPTY', tenantId, weekStart))) return 0;
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'oncall.manage'), ONCALL_NEXT_WEEK_EMPTY_NOTIFICATION, { weekStart, weekEnd: addDays(weekStart, 6), url: '/on-call' });
      return 1;
    });
  }

  /** Onaylı izin ama nöbet haftası hâlâ izinli kişide (izin onayından sonra nöbet atanmış): ofise bir kez uyarı. */
  async onCallUnresolved(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    return this.prisma.tx(tenantId, async (tx) => {
      const leaves = await tx.leaveRequest.findMany({ where: { status: 'APPROVED', endDate: { gte: toDay(today) } }, select: { id: true, userId: true, number: true, startDate: true, endDate: true } });
      let n = 0;
      for (const l of leaves) {
        const weeks = weeksOverlapping(dayText(l.startDate), dayText(l.endDate));
        const hit = await tx.onCallWeek.findMany({ where: { userId: l.userId, weekStart: { in: weeks.map(toDay) } }, select: { weekStart: true } });
        for (const w of hit) {
          if (!(await remember(tx, tenantId, 'LEAVE_ONCALL', l.id, dayText(w.weekStart)))) continue;
          const u = await tx.user.findUniqueOrThrow({ where: { id: l.userId }, ...userRef });
          await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'oncall.manage'), 'leave.oncall_unresolved', { leaveId: l.id, name: fullName(u), weekStart: dayText(w.weekStart) });
          n++;
        }
      }
      return n;
    });
  }

  /**
   * Personel belgesi bitişine 60 ve 30 gün kala ve bitiş günü ofise uyarı: her belge ve eşik için bir kez, günde tek
   * toplu bildirim. Dönen: yeni uyarılan belge-eşik sayısı.
   */
  async documents(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    const s = await this.settings.staffSettings(tenantId);
    const thresholds = [...new Set(s.documentWarnDays)].sort((a, b) => b - a);
    if (!thresholds.length) return 0;
    const maxDays = thresholds[0]!;
    return this.prisma.tx(tenantId, async (tx) => {
      const docs = await tx.staffDocument.findMany({ where: { archivedAt: null, validUntil: { not: null, lte: toDay(addDays(today, maxDays)) } }, select: { id: true, userId: true, type: true, validUntil: true } });
      const items: { documentId: string; userId: string; type: string; validUntil: string; threshold: number }[] = [];
      for (const d of docs) {
        const valid = dayText(d.validUntil!);
        const left = Math.round((Date.parse(`${valid}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
        // En küçük geçilmiş eşik (60 → 30 → 0); bitişi geçmiş belge için yalnızca "0" eşiği.
        const reached = thresholds.filter((th) => left <= th);
        if (!reached.length) continue;
        const th = Math.min(...reached);
        if (await remember(tx, tenantId, `DOC_D${th}`, d.id, valid)) items.push({ documentId: d.id, userId: d.userId, type: d.type, validUntil: valid, threshold: th });
      }
      if (!items.length) return 0;
      // Yeni eşiğe giren belgeler tek bildirimde toplanır (tarama günde bir kez yeni eşik bulur).
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'staff.manage'), 'staff.documents_expiring', { count: items.length, items: items.slice(0, 20) });
      return items.length;
    });
  }
}

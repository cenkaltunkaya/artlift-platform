import { alreadyDeleted, deleteStamp, deletedInfo, notDeletable, notDeleted, RESTORE_STAMP } from '../common/deletion.js';
import { HttpStatus, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  completeMaintenanceSchema,
  distanceM,
  istanbulDate,
  MAINTENANCE_WHEN,
  type MaintenanceWhen,
  maintenanceListSchema,
  maintenancePlanSchema,
  maintenanceSkipSchema,
  maintenanceReassignSchema,
  periodOf,
  searchKey,
  shiftPeriod,
  startMaintenanceSchema,
  unansweredItems,
  type Checklist,
  type CheckResult,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import { occurredAtOr } from '../common/offline.js';
import { IMAGE_TYPES, matchesImageSignature, type UploadedFile } from '../common/images.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { assertStartAllowed, checkSite, fieldLocation, locationData } from '../field/site-check.js';
import { qrPermissionInfo, useQrPermission } from '../field/qr-permission.service.js';
import { maintenancePriceDay, mineOr, periodDate } from './scope.js';
import { assertManagerInformed, clampCompletedAt, newPublicToken, splitUploads, storeUpload } from '../field/uploads.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { FieldChargeService } from '../account/field-charge.service.js';
import { AccountService } from '../account/account.service.js';
import { StorageService } from '../storage/storage.service.js';
import { StockService } from '../stock/stock.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { contractPriceOn, hadContractBy, usersWithPermission } from '../contracts/common.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { notifyUsers } from '../messaging/outbox.js';

type StartInput = z.output<typeof startMaintenanceSchema>;
type CompleteInput = z.output<typeof completeMaintenanceSchema>;
type ListQuery = z.output<typeof maintenanceListSchema> & { elevatorId?: string; includeSkipped?: boolean };

/** Bakım listesinde sütuna göre sıralama (ekran-masaustu-saha-04); bilinmeyen anahtar varsayılan sıra. */
function maintenanceOrder(sort: string | undefined): Prisma.MaintenanceOrderByWithRelationInput[] {
  const dir: Prisma.SortOrder = sort?.startsWith('-') ? 'desc' : 'asc';
  const base: Prisma.MaintenanceOrderByWithRelationInput[] = [{ status: 'asc' }, { plannedDate: { sort: 'asc', nulls: 'last' } }, { completedAt: 'desc' }, { id: 'asc' }];
  switch (sort?.replace(/^-/, '')) {
    case 'elevator':
      return [{ elevator: { building: { name: dir } } }, { elevator: { name: dir } }, { id: 'asc' }];
    case 'planned':
      return [{ plannedDate: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
    case 'technician':
      return [{ elevator: { maintenanceTechnician: { firstName: dir } } }, { elevator: { maintenanceTechnician: { lastName: dir } } }, ...base];
    case 'status':
      return [{ status: dir }, { plannedDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }];
    case 'date':
      return [{ completedAt: { sort: dir, nulls: 'last' } }, { id: 'asc' }];
    default:
      return base;
  }
}

export { FILE_MAX_BYTES, PHOTO_MAX } from '../field/uploads.js';

type ViewCheck = { performedById: string | null; assignedTechnicianId: string | null; reassignedAt: Date | null; elevator: { maintenanceTechnicianId: string | null } };

/** "Bakımlarım": kartta benim olan (devredilmemiş), bana devredilen ve benim yaptığım bakımlar. */

const periodText = (d: Date) => d.toISOString().slice(0, 7);
/**
 * Listesi açılabilen (kayıtları oluşturulan) aylar: içinde bulunulan ay ve bir sonraki ay. Sonraki ay önceden
 * planlanabilsin diye (saha taraması 19.12, hata 11); daha ilerisi açılmaz.
 */
const plannablePeriod = (p: string) => {
  const current = periodOf(new Date());
  return p === current || p === shiftPeriod(current, 1);
};
const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
const elevatorRef = {
  select: {
    id: true,
    code: true,
    name: true,
    type: true,
    // Kontrol listesinde asansöre uymayan bölümler "yok" olarak hazır gelsin diye (ekran-telefon-18).
    driveType: true,
    identityNo: true,
    archivedAt: true,
    // Kırmızı etikette bakım başlatılamaz: sahadaki liste bunu satırda gösterir.
    labelColor: true,
    maintenanceTechnicianId: true,
    maintenanceDay: true,
    maintenanceTechnician: userRef,
    building: {
      select: {
        id: true,
        name: true,
        region: true,
        address: true,
        district: true,
        city: true,
        latitude: true,
        longitude: true,
        managerName: true,
        managerPhone: true,
        customer: { select: { id: true, name: true } },
      },
    },
  },
} as const;

const listSelect = {
  id: true,
  number: true,
  period: true,
  status: true,
  startedAt: true,
  completedAt: true,
  startMethod: true,
  locationStatus: true,
  distanceM: true,
  faultCount: true,
  signatureFileId: true,
  signatureMissingReason: true,
  version: true,
  assignedTechnicianId: true,
  reassignedAt: true,
  plannedDate: true,
  skippedAt: true,
  skipReason: true,
  performedBy: userRef,
  assignedTechnician: userRef,
  elevator: elevatorRef,
} satisfies Prisma.MaintenanceSelect;

type ListRow = Prisma.MaintenanceGetPayload<{ select: typeof listSelect }>;

const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Bakımın o ayki sorumlusu: yapan kişi; yoksa devredildiyse devralan; yoksa asansör kartındaki bakım teknisyeni.
 * Liste, teknisyen süzgeci ve yük tablosu aynı kuralı kullanır (mineOr ile aynı).
 */
function responsible<U extends { id: string }>(m: { performedBy: U | null; reassignedAt: Date | null; assignedTechnician: U | null; elevator: { maintenanceTechnician: U | null } }): U | null {
  return m.performedBy ?? (m.reassignedAt ? m.assignedTechnician : m.elevator.maintenanceTechnician);
}

/**
 * Gecikti: bakım bitmedi ve planlanan günü geçti ya da kendi ayı geçti (önceki aydan kalan; saha taraması 19.12, hata 11).
 * Önceki aydan kalan bakım günü verilmemiş olsa da gecikmiştir.
 */
function isOverdue(m: { status: string; period: Date; skippedAt?: Date | null }, planned: string | null, today: string) {
  if (m.status === 'COMPLETED' || m.skippedAt) return false;
  return Boolean((planned && planned < today) || periodText(m.period) < today.slice(0, 7));
}

function listView(m: ListRow, today = istanbulDate()) {
  const b = m.elevator.building;
  const planned = dayText(m.plannedDate);
  return {
    ...m,
    period: periodText(m.period),
    plannedDate: planned,
    overdue: isOverdue(m, planned, today),
    /** Önceki aydan kalan, yapılmamış bakım (içinde bulunulan ayın listesinde görünür). */
    carriedOver: m.status !== 'COMPLETED' && !m.skippedAt && periodText(m.period) < today.slice(0, 7),
    responsible: responsible(m),
    signed: Boolean(m.signatureFileId),
    signatureFileId: undefined,
    elevator: { ...m.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
  };
}

@Injectable()
export class MaintenanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly notify: ManagerNotifyService,
    private readonly stock: StockService,
    private readonly account: AccountService,
    private readonly fieldCharges: FieldChargeService,
  ) {}

  /**
   * Ayın bakım listesini açar: aktif her asansör için o aya ait kayıt yoksa oluşturur.
   * Tekrar çalıştırmak güvenlidir (tekil anahtar). Ay içinde eklenen asansörler de listeye girer.
   */
  async ensurePeriod(tenantId: string, period: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      // Aday carinin (teklif aşamasındaki) ve montajdaki (Aşama 8) asansör bakım listesine girmez. Montajı bu ay (veya
      // sonra) teslim edilen asansör bir sonraki ayın listesine girer (İstanbul saatiyle ay başı = UTC 21:00, önceki gün).
      const monthStart = new Date(periodDate(period).getTime() - 3 * 3_600_000);
      const installed = await tx.workOrder.findMany({ where: { type: 'INSTALLATION', status: 'DELIVERED', deliveredAt: { gte: monthStart } }, select: { elevatorIds: true } });
      const missing = await tx.elevator.findMany({
        where: {
          archivedAt: null,
          lifecycle: 'ACTIVE',
          building: { customer: { status: 'ACTIVE' } },
          maintenances: { none: { period: periodDate(period) } },
          ...(installed.length ? { id: { notIn: installed.flatMap((w) => w.elevatorIds) } } : {}),
        },
        select: { id: true, maintenanceTechnicianId: true, maintenanceDay: true },
      });
      if (!missing.length) return 0;
      const day = (d: number | null) => (d ? new Date(`${period}-${String(d).padStart(2, '0')}T00:00:00Z`) : null);
      // Aşama 12: o anki bakım teknisyeni kayda yazılır (performans "atanan bakım" ölçütü bu alandan hesaplanır).
      const r = await tx.maintenance.createMany({
        data: missing.map((e) => ({ id: uuidv7(), tenantId, elevatorId: e.id, period: periodDate(period), assignedTechnicianId: e.maintenanceTechnicianId, plannedDate: day(e.maintenanceDay) })),
        skipDuplicates: true,
      });
      return r.count;
    });
  }

  /**
   * Liste süzgeci. `carryOver`: içinde bulunulan ay seçiliyse önceki aylardan kalan yapılmamış bakımlar da listeye girer
   * (ay dönümünde geciken bakım kaybolmasın; saha taraması 19.12, hata 11). Raporların ay sayıları bunu kullanmaz.
   */
  private where(q: ListQuery, opts: { carryOver?: boolean } = {}): Prisma.MaintenanceWhereInput {
    const current = periodOf(new Date());
    const period = q.period ?? current;
    const carry = Boolean(opts.carryOver && !q.elevatorId && period === current);
    const elevator: Prisma.ElevatorWhereInput = {};
    const and: Prisma.MaintenanceWhereInput[] = [];
    // Teknisyen süzgeci listedeki "Teknisyen" sütunuyla aynı kuralı izler: devredilen bakım devralanda görünür.
    if (q.technicianId === 'none') {
      and.push({ performedById: null, OR: [{ reassignedAt: null, elevator: { maintenanceTechnicianId: null } }, { reassignedAt: { not: null }, assignedTechnicianId: null }] });
    } else if (q.technicianId) and.push({ OR: mineOr(q.technicianId) });
    if (q.region) elevator.building = { region: q.region };
    if (q.q) {
      const words = searchKey(q.q).split(' ').filter(Boolean);
      elevator.AND = words.map((w) => ({
        OR: [{ search: { contains: w } }, { building: { search: { contains: w } } }, { building: { customer: { search: { contains: w } } } }],
      }));
    }
    const where: Prisma.MaintenanceWhereInput = { elevator, AND: and, deletedAt: null };
    if (q.when) {
      const today = istanbulDate();
      const open: Prisma.MaintenanceWhereInput = { status: { not: 'COMPLETED' } };
      const day = (s: string) => new Date(`${s}T00:00:00Z`);
      const ownMonth: Prisma.MaintenanceWhereInput = { period: { gte: periodDate(current) } };
      if (q.when === 'OVERDUE') and.push(open, { OR: [{ plannedDate: { lt: day(today) } }, { period: { lt: periodDate(current) } }] });
      if (q.when === 'TODAY') and.push({ plannedDate: day(today) });
      if (q.when === 'WEEK') and.push({ plannedDate: { gte: day(today), lt: new Date(day(today).getTime() + 7 * 86_400_000) } });
      // Önceki aydan kalan, günü verilmemiş bakım "Gecikti"de sayılır; "Gün verilmemiş"te ikinci kez sayılmaz.
      if (q.when === 'UNPLANNED') and.push(open, { plannedDate: null }, ...(carry ? [ownMonth] : []));
    }
    if (q.elevatorId) where.elevatorId = q.elevatorId;
    else {
      if (carry) and.push({ OR: [{ period: periodDate(period) }, { period: { lt: periodDate(period) }, status: { not: 'COMPLETED' } }] });
      else where.period = periodDate(period);
      // Arşivlenen veya montaja alınan asansörün yapılmamış bakımı listede görünmez; yapılmış olan görünür.
      where.OR = [{ status: 'COMPLETED' }, { elevator: { archivedAt: null, lifecycle: 'ACTIVE' } }];
    }
    if (q.status) where.status = q.status;
    if (q.flag === 'UNSIGNED') Object.assign(where, { status: 'COMPLETED', signatureFileId: null });
    if (q.flag === 'QR_SKIPPED') where.startMethod = 'MANUAL';
    if (q.flag === 'FAR') where.locationStatus = { in: ['FAR', 'MISSING'] };
    if (q.flag === 'FAULTS') where.faultCount = { gt: 0 };
    // Denetim 24.12.2026 (backend-saha-14): "yapılmadı" kapatılan bakım gizlidir (deleted_at dolu); yalnız "Yapılmadı"
    // süzgecinde ve asansörün bakım geçmişinde (`includeSkipped`) ayrı satır olarak görünür.
    if (q.flag === 'SKIPPED') Object.assign(where, { deletedAt: undefined, skippedAt: { not: null } });
    else if (q.elevatorId && q.includeSkipped) {
      delete where.deletedAt;
      and.push({ OR: [{ deletedAt: null }, { skippedAt: { not: null } }] });
    }
    return where;
  }

  /**
   * Aşama 13: ayın bakım sayıları, liste ekranının süzgeç tanımıyla (panel ve liste aynı sayıyı gösterir; kabul 17).
   * Oranların paydası: toplam (tamamlama) ve tamamlanan (imzasız / QR'sız / binadan uzak).
   */
  async monthCounts(tx: Tx, period: string, filters: { technicianId?: string; region?: string } = {}) {
    const q = (extra: Partial<ListQuery> = {}) => this.where({ period, limit: 1, ...filters, ...extra } as ListQuery);
    const grouped = await tx.maintenance.groupBy({ by: ['status'], where: q(), _count: { _all: true } });
    const count = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return {
      period,
      total: grouped.reduce((a, g) => a + g._count._all, 0),
      planned: count('PLANNED'),
      inProgress: count('IN_PROGRESS'),
      completed: count('COMPLETED'),
      unsigned: await tx.maintenance.count({ where: q({ flag: 'UNSIGNED' }) }),
      qrSkipped: await tx.maintenance.count({ where: q({ flag: 'QR_SKIPPED', status: 'COMPLETED' }) }),
      far: await tx.maintenance.count({ where: q({ flag: 'FAR', status: 'COMPLETED' }) }),
      /** Ofisin "yapılmadı" kapattığı bakımlar (toplama girmez). */
      skipped: await tx.maintenance.count({ where: q({ flag: 'SKIPPED' }) }),
    };
  }

  /** Ofis listesi: ay, durum, teknisyen, bölge ve uyarı süzgeçleri; üstte sayılar. */
  async list(auth: AuthContext, q: ListQuery) {
    const period = q.period ?? periodOf(new Date());
    // mimari-08: "devamını yükle" (imleçli) isteklerinde ay yeniden taranmaz; ilk sayfa zaten açtı.
    if (!q.elevatorId && !q.cursor && plannablePeriod(period)) await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where = this.where(q, { carryOver: true });
      const rows = await tx.maintenance.findMany({
        where,
        select: listSelect,
        orderBy: q.elevatorId ? [{ period: 'desc' }] : maintenanceOrder(q.sort),
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const today = istanbulDate();
      const page = toPage(rows.map((r) => listView(r, today)), q.limit);
      // mimari-08: sayılar yalnız ilk sayfada döner ("devamını yükle" listeyi uzatır, üstteki sayıları değiştirmez).
      if (q.elevatorId || q.cursor) return page;
      const { status: _s, flag: _f, when: _w, ...rest } = q;
      const { counts, when } = await this.listCounts(tx, this.where({ ...rest }, { carryOver: true }), period, today);
      return { ...page, period, counts, when };
    });
  }

  /**
   * mimari-08: durum ve zaman dilimi sayıları tek sorguda (önce 5 ayrı sorguydu). Kayıtlar veritabanında durum + gün + ay
   * kümelerine toplanır; dilimler burada `where({ when })` ile aynı tanımla ayrılır (eşitliği testle korunur).
   */
  private async listCounts(tx: Tx, where: Prisma.MaintenanceWhereInput, period: string, today: string) {
    const counts = { PLANNED: 0, IN_PROGRESS: 0, COMPLETED: 0 };
    const when: Record<MaintenanceWhen, number> = { OVERDUE: 0, TODAY: 0, WEEK: 0, UNPLANNED: 0 };
    const current = periodOf(new Date());
    const weekEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    const groups = await tx.maintenance.groupBy({ by: ['status', 'plannedDate', 'period'], where, _count: { _all: true } });
    for (const g of groups) {
      const n = g._count._all;
      const day = dayText(g.plannedDate);
      const past = periodText(g.period) < current;
      const open = g.status !== 'COMPLETED';
      counts[g.status] += n;
      if (open && ((day && day < today) || past)) when.OVERDUE += n;
      if (day === today) when.TODAY += n;
      if (day && day >= today && day < weekEnd) when.WEEK += n;
      if (open && !day && !(period === current && past)) when.UNPLANNED += n;
    }
    return { counts, when };
  }

  /**
   * Ar-Ge tur 10 (dağıtım panosu): bir günün bakımları — planlanan günü o gün olanlar ve o gün (Türkiye saati)
   * tamamlananlar. Satırlar ofis listesiyle aynı görünümdedir (sorumlu, gecikti, bina konumu). Bugünse `overdue`
   * listenin "Gecikti" sayısıdır (önceki aydan kalanlar dahil); diğer günlerde `null`.
   */
  async day(auth: AuthContext, date: string) {
    const today = istanbulDate();
    const { rows } = await this.rangeRows(auth, date, date, { take: 1000 });
    const overdue =
      date === today
        ? await this.prisma.tx(auth.tenantId, (tx) => tx.maintenance.count({ where: this.where({ period: periodOf(new Date()), when: 'OVERDUE', limit: 1 } as ListQuery, { carryOver: true }) }))
        : null;
    return { items: rows.map((r) => listView(r, today)), overdue };
  }

  /**
   * Ar-Ge tur 11 (takvim): [from, to] günlerindeki bakımlar, `day` ile aynı tanım (planlanan günü aralıkta olanlar ∪
   * aralıkta Türkiye saatiyle tamamlananlar; liste kuralı). `technicianId` liste süzgeciyle aynı kural (`mineOr`).
   * `truncated`: `take` sınırına ulaşıldı.
   */
  async range(auth: AuthContext, from: string, to: string, opts: { technicianId?: string; take?: number } = {}) {
    const today = istanbulDate();
    const { rows, truncated } = await this.rangeRows(auth, from, to, opts);
    return { items: rows.map((r) => listView(r, today)), truncated };
  }

  private async rangeRows(auth: AuthContext, from: string, to: string, opts: { technicianId?: string; take?: number }) {
    const take = opts.take ?? 1000;
    for (let p = from.slice(0, 7); p <= to.slice(0, 7); p = shiftPeriod(p, 1)) if (plannablePeriod(p)) await this.ensurePeriod(auth.tenantId, p);
    const start = new Date(`${from}T00:00:00+03:00`);
    const end = new Date(new Date(`${to}T00:00:00+03:00`).getTime() + 86_400_000);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.maintenance.findMany({
        where: {
          deletedAt: null,
          AND: [
            { OR: [{ plannedDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } }, { completedAt: { gte: start, lt: end } }] },
            // Liste kuralı: arşivlenen / montaja alınan asansörün yapılmamış bakımı görünmez.
            { OR: [{ status: 'COMPLETED' }, { elevator: { archivedAt: null, lifecycle: 'ACTIVE' } }] },
            ...(opts.technicianId ? [{ OR: mineOr(opts.technicianId) }] : []),
          ],
        },
        select: listSelect,
        orderBy: [{ status: 'asc' }, { id: 'asc' }],
        take: take + 1,
      });
      return { rows: rows.slice(0, take), truncated: rows.length > take };
    });
  }

  /** Teknisyenin bu ayki listesi: kendisine atanmış asansörler + kendi başlattıkları. */
  async mine(auth: AuthContext, q: { region?: string; q?: string }) {
    const period = periodOf(new Date());
    await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const base = this.where({ period, region: q.region, q: q.q, limit: 500 }, { carryOver: true });
      const rows = await tx.maintenance.findMany({
        where: { AND: [base, { OR: mineOr(auth.userId) }] },
        select: listSelect,
        // Bakım planlama: günü verilenler gün sırasıyla önde; sonra bölge/bina sırası.
        orderBy: [
          { plannedDate: { sort: 'asc', nulls: 'last' } },
          { elevator: { building: { region: 'asc' } } },
          { elevator: { building: { name: 'asc' } } },
          { elevator: { name: 'asc' } },
        ],
        take: 500,
      });
      const active = await tx.maintenance.findFirst({ where: { performedById: auth.userId, status: 'IN_PROGRESS' }, select: listSelect });
      const today = istanbulDate();
      return { period, items: rows.map((r) => listView(r, today)), active: active ? listView(active, today) : null };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.load(auth.tenantId, { id }, (m) => this.assertCanView(auth, m), auth.permissions.has('maintenance.read'));
  }

  /** Portal için iç okuma (kapsam denetimi çağırandadır); ücret dönmez. */
  async getInternal(tenantId: string, id: string) {
    return this.load(tenantId, { id }, (m) => {
      if (m.deletedAt) throw Errors.notFound();
    }, false);
  }

  /** Herkese açık form bağlantısı (yöneticiye giden SMS): yalnızca tamamlanmış, ücretsiz görünüm. */
  async getByPublicToken(tenantId: string, token: string) {
    return this.load(tenantId, { publicToken: token }, (m) => {
      if (m.status !== 'COMPLETED' || m.deletedAt) throw Errors.notFound();
    }, false);
  }

  private async load(
    tenantId: string,
    where: Prisma.MaintenanceWhereUniqueInput,
    check: (m: ViewCheck & { status: string; deletedAt: Date | null }) => void,
    canSeePrice: boolean,
  ) {
    return this.prisma.tx(tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where, include: { performedBy: userRef, assignedTechnician: userRef, elevator: elevatorRef } });
      if (!m) throw Errors.notFound();
      check(m);
      const b = m.elevator.building;
      const planned = dayText(m.plannedDate);
      return {
        ...m,
        period: periodText(m.period),
        plannedDate: planned,
        overdue: isOverdue(m, planned, istanbulDate()),
        carriedOver: m.status !== 'COMPLETED' && periodText(m.period) < istanbulDate().slice(0, 7),
        responsible: responsible(m),
        latitude: num(m.latitude),
        longitude: num(m.longitude),
        price: canSeePrice ? num(m.price) : undefined,
        // Ar-Ge tur 6 kalanları: QR'sız başlatma ofis izniyle yapıldıysa (yalnız iç görünüm).
        qrPermission: canSeePrice && m.qrPermissionId ? await qrPermissionInfo(tx, m.qrPermissionId) : null,
        elevator: { ...m.elevator, building: { ...b, latitude: num(b.latitude), longitude: num(b.longitude) } },
        ...(await deletedInfo(tx, m)),
      };
    });
  }

  /** Ofis (maintenance.read) her bakımı görür; teknisyen kendi yaptığını veya kendisine atanmışı. */
  private assertCanView(auth: AuthContext, m: ViewCheck) {
    if (auth.permissions.has('maintenance.read')) return;
    if (!auth.permissions.has('maintenance.perform')) throw Errors.notFound();
    if (m.performedById === auth.userId) return;
    // İzin devri yapılmışsa o ay yalnızca devralan görür; yapılmamışsa asansör kartındaki teknisyen.
    if (m.reassignedAt ? m.assignedTechnicianId === auth.userId : m.elevator.maintenanceTechnicianId === auth.userId) return;
    throw Errors.notFound();
  }

  /**
   * Aşama 12: izindeki teknisyenin o ayki bekleyen (PLANNED) bakımlarını başka teknisyene devreder. Asansör kartındaki
   * kalıcı teknisyen değişmez; devralan "Bakımlarım" listesinde görür. Devralana uygulama bildirimi gider.
   */
  async reassign(auth: AuthContext, input: z.output<typeof maintenanceReassignSchema>, ip: string) {
    const period = input.period ?? periodOf(new Date());
    // Denetim 24.12.2026 (backend-saha-15): devir de yalnız bu ay ve gelecek ay için çalışır. Eskiden istenen her ay
    // için bakım kaydı açıyordu (ileri ay erkenden açılıyor, geçmiş ay bütün asansörlere "gecikmiş" bakım üretiyordu).
    if (!plannablePeriod(period)) throw Errors.badRequest('MAINTENANCE_PERIOD_NOT_PLANNABLE');
    await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ok = await tx.user.count({ where: { ...staffWhere, id: input.toUserId } });
      if (!ok) throw Errors.badRequest('STAFF_NOT_FOUND');
      const where: Prisma.MaintenanceWhereInput = {
        period: periodDate(period),
        status: 'PLANNED',
        deletedAt: null,
        OR: [{ reassignedAt: null, elevator: { maintenanceTechnicianId: input.fromUserId } }, { reassignedAt: { not: null }, assignedTechnicianId: input.fromUserId }],
        ...(input.elevatorIds ? { elevatorId: { in: input.elevatorIds } } : {}),
      };
      const rows = await tx.maintenance.findMany({ where, select: { id: true, elevator: { select: { code: true } } } });
      if (!rows.length) return { moved: 0 };
      await tx.maintenance.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { assignedTechnicianId: input.toUserId, reassignedAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.reassign',
        entityType: 'maintenance',
        after: { period, fromUserId: input.fromUserId, toUserId: input.toUserId, elevators: rows.map((r) => r.elevator.code) },
        ip,
      });
      await notifyUsers(tx, auth.tenantId, [input.toUserId], 'maintenance.reassigned', { period, count: rows.length });
      return { moved: rows.length };
    });
  }

  /**
   * Bakım planlama: ayın teknisyen yükü. Her teknisyen için toplam / biten / kalan / geciken / günü verilmemiş.
   * Sorumlu kişi listedeki kuralla aynı (yapan > devralan > asansör kartı). Sorumlusu olmayanlar `null` satırında.
   */
  async workload(auth: AuthContext, q: { period?: string; region?: string }) {
    const period = q.period ?? periodOf(new Date());
    if (plannablePeriod(period)) await this.ensurePeriod(auth.tenantId, period);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.maintenance.findMany({
        where: this.where({ period, region: q.region, limit: 1 } as ListQuery, { carryOver: true }),
        select: {
          status: true,
          period: true,
          plannedDate: true,
          reassignedAt: true,
          performedBy: userRef,
          assignedTechnician: userRef,
          elevator: { select: { maintenanceTechnician: userRef } },
        },
      });
      const today = istanbulDate();
      type Row = { technician: { id: string; firstName: string; lastName: string } | null; total: number; done: number; inProgress: number; overdue: number; unplanned: number; today: number };
      const by = new Map<string, Row>();
      for (const r of rows) {
        const who = responsible(r);
        const key = who?.id ?? '';
        const row = by.get(key) ?? { technician: who, total: 0, done: 0, inProgress: 0, overdue: 0, unplanned: 0, today: 0 };
        const day = dayText(r.plannedDate);
        row.total++;
        if (r.status === 'COMPLETED') row.done++;
        else {
          if (r.status === 'IN_PROGRESS') row.inProgress++;
          if (isOverdue(r, day, today)) row.overdue++;
          else if (!day) row.unplanned++;
          else if (day === today) row.today++;
        }
        by.set(key, row);
      }
      const items = [...by.values()].sort((a, b) => {
        if (!a.technician !== !b.technician) return a.technician ? -1 : 1;
        return b.total - b.done - (a.total - a.done) || `${a.technician?.firstName} ${a.technician?.lastName}`.localeCompare(`${b.technician?.firstName} ${b.technician?.lastName}`, 'tr');
      });
      return { period, items };
    });
  }

  /**
   * Bakım planlama: seçili bekleyen bakımlara gün ve/veya teknisyen verir. Yalnızca "bekliyor" durumundakiler değişir
   * (başlamış ve bitmiş bakım olduğu gibi kalır, sayısı `skipped` ile döner). Gün bakımın kendi ayında olmalı.
   * Teknisyen değişirse yalnız o ay için geçer (asansör kartı değişmez) ve yeni teknisyene uygulama bildirimi gider.
   */
  async plan(auth: AuthContext, input: z.output<typeof maintenancePlanSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.technicianId) {
        const ok = await tx.user.count({ where: { ...staffWhere, id: input.technicianId } });
        if (!ok) throw Errors.badRequest('STAFF_NOT_FOUND');
      }
      const rows = await tx.maintenance.findMany({
        where: { id: { in: input.ids }, status: 'PLANNED', deletedAt: null },
        select: { id: true, period: true, plannedDate: true, assignedTechnicianId: true, reassignedAt: true, elevator: { select: { code: true, maintenanceTechnicianId: true } } },
      });
      if (input.plannedDate) {
        // Gün bakımın kendi ayında olmalı; önceki aydan kalan (gecikmiş) bakıma içinde bulunulan aydan gün de verilebilir.
        const month = input.plannedDate.slice(0, 7);
        const current = periodOf(new Date());
        const ok = (r: { period: Date }) => periodText(r.period) === month || (periodText(r.period) < current && month === current);
        if (rows.some((r) => !ok(r))) throw Errors.badRequest('MAINTENANCE_DATE_OUTSIDE_PERIOD');
      }
      if (!rows.length) return { updated: 0, skipped: input.ids.length };
      const data: Prisma.MaintenanceUpdateManyMutationInput & { assignedTechnicianId?: string } = { version: { increment: 1 } };
      if (input.plannedDate !== undefined) data.plannedDate = input.plannedDate ? new Date(`${input.plannedDate}T00:00:00Z`) : null;
      if (input.technicianId) Object.assign(data, { assignedTechnicianId: input.technicianId, reassignedAt: new Date() });
      await tx.maintenance.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.plan',
        entityType: 'maintenance',
        before: rows.map((r) => ({ elevator: r.elevator.code, plannedDate: dayText(r.plannedDate), technicianId: r.reassignedAt ? r.assignedTechnicianId : r.elevator.maintenanceTechnicianId })),
        after: { elevators: rows.map((r) => r.elevator.code), plannedDate: input.plannedDate, technicianId: input.technicianId },
        ip,
      });
      if (input.technicianId && input.technicianId !== auth.userId) {
        await notifyUsers(tx, auth.tenantId, [input.technicianId], 'maintenance.reassigned', { period: periodText(rows[0]!.period), count: rows.length });
      }
      return { updated: rows.length, skipped: input.ids.length - rows.length };
    });
  }

  /**
   * Denetim 24.12.2026 (backend-saha-14): yapılmayan eski ay bakımlarını toplu "yapılmadı olarak kapat" (ofis,
   * `maintenance.manage`). Yalnız bekleyen (PLANNED) ve içinde bulunulan aydan ÖNCEKİ ayın bakımları kapanır; bu ayın,
   * başlamış ya da tamamlanmış bakımlar atlanır. Borç yazılmaz (borç yalnız tamamlanan bakımda yazılır). Kayıt silinmez:
   * "Sil" ile aynı şekilde gizlenir (teknisyenin listesinden ve QR sırasından çıkar, Yönetim > Silinenler'den geri
   * getirilebilir) ve ayrıca "yapılmadı" olarak işaretlenir; gerekçe kayda ve işlem geçmişine yazılır.
   */
  async skip(auth: AuthContext, input: z.output<typeof maintenanceSkipSchema>, ip: string) {
    const current = periodDate(periodOf(new Date()));
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.maintenance.findMany({
        where: { id: { in: input.ids }, status: 'PLANNED', deletedAt: null, period: { lt: current } },
        select: { id: true, period: true, elevator: { select: { code: true } } },
        orderBy: { id: 'asc' },
      });
      if (!rows.length) return { skipped: 0, ignored: input.ids.length };
      const now = new Date();
      // Koşullu yazım: tarama ile aynı anda sahada başlatılan bakım kapanmaz.
      const { count } = await tx.maintenance.updateMany({
        where: { id: { in: rows.map((r) => r.id) }, status: 'PLANNED', deletedAt: null },
        data: { ...deleteStamp(auth.userId), skippedAt: now, skipReason: input.reason, version: { increment: 1 } },
      });
      const done = count === rows.length ? rows : await tx.maintenance.findMany({ where: { id: { in: rows.map((r) => r.id) }, skippedAt: now }, select: { id: true, period: true, elevator: { select: { code: true } } } });
      for (const r of done)
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'maintenance.skip', entityType: 'maintenance', entityId: r.id, before: { status: 'PLANNED', elevator: r.elevator.code, period: periodText(r.period) }, after: { reason: input.reason }, ip });
      return { skipped: done.length, ignored: input.ids.length - done.length };
    });
  }

  /** Sahada başlatma: QR (veya yetkiyle kod), konum zorunlu; kontrol listesi o anki şablondan kopyalanır. */
  async start(auth: AuthContext, input: StartInput, ip: string) {
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    const loc = fieldLocation(input.location, input.at);
    assertStartAllowed(auth, cfg, { ...input, location: loc });
    const period = periodOf(new Date());
    const elevator = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.elevator.findFirst({
        where: { code: { equals: input.code.toUpperCase(), mode: 'insensitive' } },
        select: { id: true, archivedAt: true, lifecycle: true, building: { select: { customer: { select: { status: true } } } } },
      }),
    );
    if (!elevator) throw Errors.badRequest('ELEVATOR_CODE_NOT_FOUND');
    if (elevator.archivedAt) throw Errors.conflict('ELEVATOR_ARCHIVED');
    if (elevator.lifecycle === 'INSTALLING') throw Errors.conflict('ELEVATOR_INSTALLING');
    if (elevator.building.customer.status === 'PROSPECT') throw Errors.conflict('CUSTOMER_IS_PROSPECT');
    await this.ensurePeriod(auth.tenantId, period);

    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Önceki aydan kalan yapılmamış bakım varsa önce o yapılır (kendi ayının bakımı olarak kapanır; saha 19.12, hata 11).
      const m =
        (await tx.maintenance.findFirst({
          where: { elevatorId: elevator.id, period: { lt: periodDate(period) }, status: { not: 'COMPLETED' }, deletedAt: null },
          orderBy: { period: 'asc' },
          include: { elevator: elevatorRef, performedBy: userRef },
        })) ??
        (await tx.maintenance.findUnique({
          where: { tenantId_elevatorId_period: { tenantId: auth.tenantId, elevatorId: elevator.id, period: periodDate(period) } },
          include: { elevator: elevatorRef, performedBy: userRef },
        }));
      if (!m) throw Errors.notFound();
      // Denetim 24.12.2026 (backend-saha-10): satır kilidiyle durum yeniden okunur. Aynı anda iki teknisyen okutursa
      // ikincisi "başka teknisyen başlatmış" yanıtını alır (eskiden sonuncusu kaydın üzerine yazıyordu).
      await tx.$queryRaw`SELECT id FROM maintenance WHERE id = ${m.id}::uuid FOR NO KEY UPDATE`;
      const locked = await tx.maintenance.findUniqueOrThrow({ where: { id: m.id }, select: { status: true, performedById: true, deletedAt: true, locationStatus: true, distanceM: true } });
      Object.assign(m, locked);
      // "Sil" (docs/01 §3): ofisin sildiği ayın bakımı sahada başlatılmaz (Yönetim > Silinenler'den geri getirilir).
      if (m.deletedAt) throw Errors.conflict('MAINTENANCE_DELETED');
      if (m.status === 'COMPLETED') throw Errors.conflict('MAINTENANCE_ALREADY_DONE');
      if (m.status === 'IN_PROGRESS') {
        if (m.performedById === auth.userId) return { id: m.id, resumed: true, locationStatus: m.locationStatus, distanceM: m.distanceM };
        throw Errors.conflict('MAINTENANCE_IN_PROGRESS_BY_OTHER');
      }
      // Cenk 26.12.2026: kırmızı etiketli asansörde bakım başlatılmaz (QR ya da elle kod fark etmez). Etiketten önce
      // başlamış bakım yukarıda sürdürülür ve tamamlanabilir.
      if (cfg.redLabelBlocked && m.elevator.labelColor === 'RED') throw Errors.conflict('ELEVATOR_RED_LABEL');
      const other = await tx.maintenance.findFirst({ where: { performedById: auth.userId, status: 'IN_PROGRESS' }, select: { id: true } });
      if (other) throw Errors.conflict('ANOTHER_MAINTENANCE_IN_PROGRESS');
      // Kullanıcı denemesi (teknisyen-hakan): arızaya giden teknisyen telefonun kamerasıyla QR okutunca arızaya varış
      // yerine bakım başlıyordu. Kişiye atanmış açık arıza varsa bakım ancak açık onayla başlar.
      if (!input.confirmOpenFault) {
        const fault = await tx.fault.findFirst({
          where: { elevatorId: elevator.id, assigneeId: auth.userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
          orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
          select: { id: true, number: true, trapped: true },
        });
        if (fault) throw new AppError(HttpStatus.CONFLICT, 'FAULT_ASSIGNED_ON_ELEVATOR', { meta: { faultId: fault.id, number: fault.number, trapped: fault.trapped } });
      }

      const { locationStatus, distanceM: dist } = checkSite({ ref: { type: 'maintenance', id: m.id } }, cfg, m.elevator.building, loc);
      // QR izni yalnız gerçekten gerektiğinde kullanılır (QR zorunlu + kodla başlatma + kişi atlayamıyor).
      const permissionId = input.method === 'MANUAL' && cfg.qrRequired && input.qrPermissionId && !auth.permissions.has('maintenance.skip_qr') ? input.qrPermissionId : null;
      if (permissionId) await useQrPermission(tx, auth, permissionId, { kind: 'MAINTENANCE', elevatorId: elevator.id, refId: m.id });
      // Başlangıç anı telefondaki andır (çekimsiz kuyruktan geç gelen başlatmada süre doğru kalsın); gelecekteki an
      // sunucu anına çekilir, 7 günden eskisi yok sayılır.
      const now = new Date();
      const startedAt = occurredAtOr(input.at, now);
      const updated = await tx.maintenance.update({
        where: { id: m.id },
        data: {
          status: 'IN_PROGRESS',
          performedById: auth.userId,
          startedAt,
          startMethod: input.method,
          qrSkipReason: input.method === 'MANUAL' ? input.qrSkipReason : '',
          qrPermissionId: permissionId,
          ...locationData(loc),
          distanceM: dist,
          locationStatus,
          checklist: cfg.checklist as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.start',
        entityType: 'maintenance',
        entityId: m.id,
        after: {
          elevator: m.elevator.code,
          method: input.method,
          qrSkipReason: updated.qrSkipReason,
          qrPermissionId: permissionId,
          locationStatus,
          distanceM: dist,
          locationRequired: cfg.locationRequired,
          qrRequired: cfg.qrRequired,
          ...(startedAt.getTime() !== now.getTime() ? { startedAt, receivedAt: now } : {}),
        },
        ip,
      });
      return { id: m.id, resumed: false, locationStatus, distanceM: dist };
    });
  }

  /**
   * QR okutulunca ne yapılacağı (kullanıcı denemesi, teknisyen-hakan): asansör, kişiye atanmış/havuzdaki açık arızalar ve
   * bu ayın bakımı; öneri sırası: kişiye atanmış arıza (mahsur önce) → havuzdaki mahsur arıza → sürmekte olan bakım →
   * bakım. Fiyat ve iç not yok. Kişinin kapsamı dışındaki bakım da görünür (yerine bakım yapılabilir) ama öneri değildir.
   */
  async scanContext(auth: AuthContext, code: string) {
    if (!auth.permissions.has('maintenance.perform') && !auth.permissions.has('fault.claim')) throw Errors.forbidden();
    const period = periodOf(new Date());
    if (auth.permissions.has('maintenance.perform')) await this.ensurePeriod(auth.tenantId, period);
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findFirst({
        where: { code: { equals: code.trim().toUpperCase(), mode: 'insensitive' } },
        select: { id: true, code: true, name: true, archivedAt: true, lifecycle: true, labelColor: true, building: { select: { id: true, name: true, latitude: true, longitude: true } } },
      });
      if (!e || e.archivedAt) throw Errors.notFound();
      const faults = auth.permissions.has('fault.claim')
        ? await tx.fault.findMany({
            where: { elevatorId: e.id, OR: [{ status: 'OPEN' }, { assigneeId: auth.userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }] },
            orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
            select: { id: true, number: true, status: true, trapped: true, assigneeId: true, departedAt: true, arrivedAt: true },
            take: 10,
          })
        : [];
      const mSelect = { id: true, status: true, performedById: true, period: true, deletedAt: true } as const;
      const found = auth.permissions.has('maintenance.perform')
        ? ((await tx.maintenance.findFirst({
            where: { elevatorId: e.id, period: { lt: periodDate(period) }, status: { not: 'COMPLETED' }, deletedAt: null },
            orderBy: { period: 'asc' },
            select: mSelect,
          })) ??
          (await tx.maintenance.findUnique({
            where: { tenantId_elevatorId_period: { tenantId: auth.tenantId, elevatorId: e.id, period: periodDate(period) } },
            select: mSelect,
          })))
        : null;
      const m = found && !found.deletedAt ? found : null;
      const mineM = m ? await tx.maintenance.count({ where: { id: m.id, OR: mineOr(auth.userId) } }) : 0;
      const assigned = faults.filter((f) => f.assigneeId === auth.userId);
      const inProgressByMe = !!m && m.status === 'IN_PROGRESS' && m.performedById === auth.userId;
      const blocked = !!m && m.status !== 'COMPLETED' && !inProgressByMe && cfg.redLabelBlocked && e.labelColor === 'RED';
      const suggestion = assigned.length
        ? { action: 'FAULT_ARRIVE' as const, faultId: assigned[0]!.id }
        : faults.some((f) => f.trapped && f.status === 'OPEN')
          ? { action: 'FAULT_ARRIVE' as const, faultId: faults.find((f) => f.trapped && f.status === 'OPEN')!.id }
          : m && inProgressByMe
            ? { action: 'MAINTENANCE_RESUME' as const, maintenanceId: m.id }
            : m && !blocked && m.status !== 'COMPLETED' && e.lifecycle === 'ACTIVE'
              ? { action: 'MAINTENANCE_START' as const, maintenanceId: m.id }
              : { action: 'NONE' as const };
      return {
        // hasLocation: binanın konumu yoksa istemci "ilk konum kaydı" penceresini açar (koordinat burada dönmez).
        elevator: {
          id: e.id,
          code: e.code,
          name: e.name,
          building: { id: e.building.id, name: e.building.name, hasLocation: e.building.latitude !== null && e.building.longitude !== null },
        },
        faults: faults.map(({ assigneeId, ...f }) => ({ ...f, assignedToMe: assigneeId === auth.userId })),
        maintenance: m ? { id: m.id, status: m.status, period: periodText(m.period), mine: mineM > 0, inProgressByMe } : null,
        /** Bakım neden başlatılamıyor (istemci düğme yerine uyarı gösterir); engel yoksa null. */
        maintenanceBlocked: blocked ? ('RED_LABEL' as const) : null,
        suggestion,
      };
    });
  }

  /** Başlatılmış bakımı geri alır (yanlış asansör vb.): kayıt "bekliyor" durumuna döner. */
  async cancel(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true } } } });
      if (!m) throw Errors.notFound();
      this.assertCanCancel(auth, m);
      if (m.status !== 'IN_PROGRESS') throw Errors.conflict('MAINTENANCE_NOT_IN_PROGRESS');
      await this.cancelIn(tx, auth, m, ip);
      return { ok: true };
    });
  }

  private assertCanCancel(auth: AuthContext, m: { performedById: string | null }) {
    const mine = m.performedById === auth.userId && auth.permissions.has('maintenance.perform');
    if (!mine && !auth.permissions.has('maintenance.manage')) throw Errors.forbidden();
  }

  /**
   * "Sil" (docs/01 §3): başlatılmış bakım önce bugünkü geri alma kuralıyla "bekliyor"a döner, sonra gizlenir; bekleyen
   * bakım yalnız gizlenir (o ayın bakımı listelerden ve sayılardan kalkar). Tamamlanmış bakım geri alınamadığı için silinemez.
   */
  async delete(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.deleteInTx(tx, auth, id, reason, ip));
    return { ok: true };
  }

  /** İşlem içi silme. `closed`: yalnız test verisi temizliği; tamamlanmış bakım durumu değişmeden gizlenir. */
  async deleteInTx(tx: Tx, auth: AuthContext, id: string, reason: string, ip: string, opts: { closed?: boolean; chain?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM maintenance WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true } } } });
    if (!m) throw Errors.notFound();
    this.assertCanCancel(auth, m);
    if (m.deletedAt) throw alreadyDeleted();
    if (m.status === 'COMPLETED' && !opts.closed) throw notDeletable();
    if (m.status === 'IN_PROGRESS') await this.cancelIn(tx, auth, m, ip);
    await tx.maintenance.update({ where: { id }, data: { ...deleteStamp(auth.userId), version: { increment: 1 } } });
    await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'maintenance.delete', entityType: 'maintenance', entityId: id, before: { status: m.status, elevator: m.elevator.code, period: periodText(m.period) }, after: { reason, ...(opts.chain ? { chain: true } : {}) }, ip });
    return { ok: true };
  }

  async restore(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true } } } });
      if (!m) throw Errors.notFound();
      if (!auth.permissions.has('maintenance.manage')) throw Errors.forbidden();
      if (!m.deletedAt) throw notDeleted();
      await tx.maintenance.update({ where: { id }, data: { ...RESTORE_STAMP, skippedAt: null, skipReason: '', version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'maintenance.restore', entityType: 'maintenance', entityId: id, after: { elevator: m.elevator.code, period: periodText(m.period) }, ip });
    });
    return this.get(auth, id);
  }

  private async cancelIn(tx: Tx, auth: AuthContext, m: { id: string; performedById: string | null; startedAt: Date | null; elevator: { code: string } }, ip: string) {
    const id = m.id;
    {
      await tx.maintenance.update({
        where: { id },
        data: {
          status: 'PLANNED',
          performedById: null,
          startedAt: null,
          startMethod: null,
          qrSkipReason: '',
          latitude: null,
          longitude: null,
          accuracyM: null,
          distanceM: null,
          locationStatus: null,
          checklist: Prisma.DbNull,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'maintenance.cancel',
        entityType: 'maintenance',
        entityId: id,
        before: { performedById: m.performedById, startedAt: m.startedAt, elevator: m.elevator.code },
        ip,
      });
    }
  }

  /** Tamamlama: kontrol listesinin tamamı, imza veya gerekçe, en fazla 3 fotoğraf. Numara burada verilir. */
  async complete(auth: AuthContext, id: string, input: CompleteInput, files: UploadedFile[], ip: string) {
    const { signature, photos } = splitUploads(files, input.signerName);
    assertManagerInformed(input.managerInformed);

    const result = await this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        // Denetim 24.12.2026 (backend-saha-10): satır kilidi. Çift gönderimde ikinci istek ilkini bekler ve "zaten
        // tamamlandı" yanıtını alır: ikinci belge numarası verilmez, parça iki kez düşmez.
        await tx.$queryRaw`SELECT id FROM maintenance WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
        const m = await tx.maintenance.findUnique({ where: { id }, include: { elevator: { select: { code: true, name: true, importData: true, building: { select: { name: true } } } } } });
        if (!m) throw Errors.notFound();
        if (m.performedById !== auth.userId) throw Errors.notFound();
        if (m.status === 'COMPLETED') throw Errors.conflict('MAINTENANCE_ALREADY_DONE');
        if (m.status !== 'IN_PROGRESS') throw Errors.conflict('MAINTENANCE_NOT_IN_PROGRESS');

        const checklist = (m.checklist ?? []) as Checklist;
        const known = new Set(checklist.flatMap((g) => g.items.map((i) => i.id)));
        const answers = Object.fromEntries(Object.entries(input.answers).filter(([k]) => known.has(k))) as Record<string, CheckResult>;
        const missing = unansweredItems(checklist, answers);
        if (missing.length) throw Errors.badRequest('CHECKLIST_INCOMPLETE', { count: missing.length });

        const now = new Date();
        const completedAt = clampCompletedAt(input.completedAt, m.startedAt!, now);
        const store = (f: UploadedFile, name: string) => storeUpload(tx, this.storage, auth, `maintenance/${id}`, f, name);
        const photoIds: string[] = [];
        for (const [i, p] of photos.entries()) photoIds.push(await store(p, `foto-${i + 1}`));
        const signatureFileId = signature ? await store(signature, 'imza') : null;

        // Ücret: bakımın ücret gününde (Türkiye saati) geçerli sözleşme fiyatı. Ücret günü kendi ayında yapılan bakımda
        // yapıldığı gün, geç yapılan bakımda ait olduğu ayın son günüdür (kendi ayının fiyatı; denetim backend-saha-05).
        // O gün sözleşme yoksa: asansörün daha önce sözleşmesi olduysa ücret boş kalır ("ücreti eksik" listesi + ofise
        // uyarı; denetim backend-para-06), hiç olmadıysa geçiş dönemi için Liftdesk aktarımındaki değer (Aşama 7).
        const priceDay = maintenancePriceDay(periodText(m.period), istanbulDate(completedAt));
        const contractPrice = await contractPriceOn(tx, m.elevatorId, priceDay);
        const noContract = !contractPrice && (await hadContractBy(tx, m.elevatorId, priceDay));
        const priceRaw = ((m.elevator.importData ?? {}) as Record<string, unknown>).maintenancePrice;
        const price = contractPrice
          ? contractPrice.price
          : !noContract && typeof priceRaw === 'string' && /^\d+(\.\d{1,2})?$/.test(priceRaw)
            ? new Prisma.Decimal(priceRaw)
            : null;
        const number = await nextDocumentNumber(tx, auth.tenantId, 'MAINTENANCE', 'BK', completedAt);
        const faultCount = Object.values(answers).filter((v) => v === 'FAULT').length;
        // Listeden seçilen parçalar aynı işlemde stoktan düşer (Aşama 6); kayıttaki liste formun anlık görüntüsü.
        const parts = await this.stock.recordUsage(tx, auth, { type: 'MAINTENANCE', id, number }, input.parts, ip);

        await tx.maintenance.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            number,
            completedAt,
            receivedAt: now,
            answers,
            faultCount,
            parts,
            note: input.note,
            photoFileIds: photoIds,
            signatureFileId,
            signerName: signature ? input.signerName : '',
            signatureMissingReason: signature ? '' : input.signatureMissingReason,
            managerInformed: true,
            publicToken: newPublicToken(),
            price,
            version: { increment: 1 },
          },
        });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'maintenance.complete',
          entityType: 'maintenance',
          entityId: id,
          after: { number, elevator: m.elevator.code, faultCount, signed: Boolean(signature), managerInformed: true, photos: photoIds.length, parts: input.parts.length, priceDay, ...(noContract ? { noContract: true } : {}) },
          ip,
        });
        if (noContract) {
          await notifyUsers(tx, auth.tenantId, await usersWithPermission(tx, 'account.manage'), 'account.maintenance_no_contract', {
            maintenanceId: id,
            number,
            elevator: `${m.elevator.name} (${m.elevator.code})`,
            building: m.elevator.building.name,
            url: '/account/pending',
          });
        }
        // Denetim 24.12.2026 (urun-01): bakımda kullanılan parça ofisin "faturalanacak" kuyruğuna düşer (borç kendiliğinden yazılmaz).
        await this.fieldCharges.queueTx(tx, { tenantId: auth.tenantId, refType: 'MAINTENANCE', refId: id, refNumber: number, elevatorId: m.elevatorId, technicianId: auth.userId, parts, at: completedAt, locale: await this.account.locale(auth.tenantId) });
        // Yöneticiye: imza alınamadıysa forma bağlantılı SMS, her durumda PDF ekli e-posta. Aynı işlemde giden
        // kutusuna yazılır; gönderimi işçi yapar (hata bakımı bozmaz, istek beklemez).
        await this.notify.formCompleted(tx, auth.tenantId, 'maintenance', id, Boolean(signature));
        return { id, number, signed: Boolean(signature) };
      },
      { timeoutMs: 30_000 },
    );
    // Cariye borç (Aşama 10): tamamlama kaydedildikten sonra; hata bakımı asla bozmaz (günlük tarama yeniden dener).
    await this.account.chargeMaintenanceSafe(auth.tenantId, id, auth.userId);
    return { id: result.id, number: result.number };
  }

  /** Bakıma ait fotoğraf/imza dosyası (yalnızca bu bakımın dosyaları). */
  async file(auth: AuthContext, id: string, fileId: string) {
    const m = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.maintenance.findUnique({ where: { id }, select: { performedById: true, assignedTechnicianId: true, reassignedAt: true, photoFileIds: true, signatureFileId: true, elevator: { select: { maintenanceTechnicianId: true } } } }),
    );
    if (!m) throw Errors.notFound();
    this.assertCanView(auth, m);
    if (!m.photoFileIds.includes(fileId) && m.signatureFileId !== fileId) throw Errors.notFound();
    const f = await this.prisma.tx(auth.tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!f) throw Errors.notFound();
    return { mime: f.mime, stream: this.storage.read(f.storageKey) };
  }

  async readFile(tenantId: string, fileId: string): Promise<{ mime: string; buffer: Buffer } | null> {
    const f = await this.prisma.tx(tenantId, (tx) => tx.storedFile.findUnique({ where: { id: fileId } }));
    if (!f) return null;
    const chunks: Buffer[] = [];
    for await (const c of this.storage.read(f.storageKey)) chunks.push(c as Buffer);
    return { mime: f.mime, buffer: Buffer.concat(chunks) };
  }
}


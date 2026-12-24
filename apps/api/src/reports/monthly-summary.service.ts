import { Injectable } from '@nestjs/common';
import { addMonths, istanbulDate, istanbulDayStart, labelStatus, publicLabelStatus, quoteDisplayNumber } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { PortalService } from '../portal/portal.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from '../messaging/message.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { dayOrNull, fullName, label, requireAll, t, toDay } from './report-common.js';
import { renderReportPdf } from './report.pdf.js';
import type { Company } from '../account/account.pdf.js';

const SHORT = 80;
const short = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > SHORT ? `${one.slice(0, SHORT - 1)}…` : one;
};

/**
 * Müşteriye aylık bakım özeti (B.8): bina × ay, canlı sorgu. Müşteri DTO'su: fiyat, borç, maliyet, iç not, teknisyen
 * telefonu, kusur ret gerekçesi bu veriye HİÇ girmez (select ile yalnız gösterilecek alanlar okunur).
 */
export type MonthlySummary = Awaited<ReturnType<MonthlySummaryService['build']>>;

@Injectable()
export class MonthlySummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly portal: PortalService,
    private readonly notify: ManagerNotifyService,
    private readonly messages: MessageService,
  ) {}

  async build(tx: Tx, tenantId: string, buildingId: string, month: string) {
    const b = await tx.building.findUnique({
      where: { id: buildingId },
      select: {
        id: true,
        name: true,
        address: true,
        district: true,
        city: true,
        archivedAt: true,
        customer: { select: { name: true } },
      },
    });
    if (!b || b.archivedAt) throw Errors.notFound();
    const start = istanbulDayStart(`${month}-01`);
    const end = istanbulDayStart(`${addMonths(`${month}-01`, 1)}`);
    const s = await this.settings.inspectionSettings(tenantId);
    const due = Math.max(...s.reminderDays);
    const today = istanbulDate();

    const elevators = await tx.elevator.findMany({
      where: { buildingId, archivedAt: null },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        labelColor: true,
        labelValidUntil: true,
        maintenances: {
          where: { period: toDay(`${month}-01`), deletedAt: null },
          select: {
            id: true,
            number: true,
            status: true,
            completedAt: true,
            faultCount: true,
            signatureFileId: true,
            performedBy: { select: { firstName: true, lastName: true } },
          },
        },
        faults: {
          where: { status: { not: 'CANCELLED' }, createdAt: { gte: start, lt: end } },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            number: true,
            status: true,
            trapped: true,
            description: true,
            cause: true,
            createdAt: true,
            resolvedAt: true,
          },
        },
      },
    });
    const ids = elevators.map((e) => e.id);
    const defects = ids.length
      ? await tx.inspectionDefect.groupBy({
          by: ['inspectionId'],
          where: { status: 'OPEN', inspection: { elevatorId: { in: ids } } },
          _count: { _all: true },
        })
      : [];
    const inspections = defects.length
      ? await tx.inspection.findMany({
          where: { id: { in: defects.map((d) => d.inspectionId) } },
          select: { id: true, elevatorId: true },
        })
      : [];
    const openDefects = new Map<string, number>();
    for (const d of defects) {
      const el = inspections.find((i) => i.id === d.inspectionId)?.elevatorId;
      if (el) openDefects.set(el, (openDefects.get(el) ?? 0) + d._count._all);
    }
    // Bekleyen teklif: yalnız numara ve başlık (fiyat yok).
    const quotes = await tx.quote.findMany({
      where: { buildingId, status: 'SENT' },
      orderBy: { sentAt: 'asc' },
      select: { id: true, number: true, revision: true, title: true, sentAt: true, validUntil: true },
    });

    return {
      month,
      building: {
        id: b.id,
        name: b.name,
        address: b.address,
        district: b.district,
        city: b.city,
        customer: { name: b.customer.name },
      },
      elevators: elevators.map((e) => {
        const m = e.maintenances[0];
        const validUntil = dayOrNull(e.labelValidUntil);
        return {
          id: e.id,
          code: e.code,
          name: e.name,
          label: {
            color: e.labelColor,
            validUntil,
            status: publicLabelStatus(labelStatus(e.labelColor, validUntil, today, due).status),
          },
          openDefects: openDefects.get(e.id) ?? 0,
          maintenance:
            m && m.status === 'COMPLETED'
              ? {
                  id: m.id,
                  number: m.number,
                  completedAt: m.completedAt,
                  technician: fullName(m.performedBy),
                  notOkCount: m.faultCount,
                  signed: !!m.signatureFileId,
                }
              : null,
          maintenanceStatus: m?.status ?? null,
          faults: e.faults.map((f) => ({
            id: f.id,
            number: f.number,
            createdAt: f.createdAt,
            reason: short(f.description),
            cause: f.cause,
            status: f.status,
            trapped: f.trapped,
            resolvedAt: f.resolvedAt,
          })),
          trappedCount: e.faults.filter((f) => f.trapped).length,
        };
      }),
      pendingQuotes: quotes.map((q) => ({
        id: q.id,
        displayNumber: quoteDisplayNumber(q.number, q.revision),
        title: q.title,
        sentAt: q.sentAt,
        validUntil: dayOrNull(q.validUntil),
      })),
    };
  }

  /** Portal: yalnız bina yöneticisi (cari yöneticisi tüm binaları); kapsam dışı bina 404. */
  async portalSummary(auth: AuthContext, buildingId: string, month: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const sc = await this.portal.scope(tx, auth.userId);
      if (!sc.managerBuildingIds.includes(buildingId)) throw Errors.notFound();
      return this.build(tx, auth.tenantId, buildingId, month);
    });
  }

  /** Ofis önizlemesi (bina kartından). */
  async officeSummary(auth: AuthContext, buildingId: string, month: string) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.read', 'building.read', 'maintenance.read']);
    return this.prisma.tx(auth.tenantId, (tx) => this.build(tx, auth.tenantId, buildingId, month));
  }

  private async company(tenantId: string): Promise<{ locale: string; company: Company }> {
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    return {
      locale: s.defaultLocale,
      company: {
        name: s.companyName,
        phone: s.phone,
        email: s.email,
        address: s.address,
        taxOffice: s.taxOffice,
        taxNumber: s.taxNumber,
        logo,
        color: s.primaryColor,
      },
    };
  }

  async pdf(auth: AuthContext, data: MonthlySummary, ip: string, portal: boolean, opts: { audit?: boolean } = {}) {
    const { company, locale: fallback } = await this.company(auth.tenantId);
    const user = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUnique({ where: { id: auth.userId }, select: { locale: true } }),
    );
    const L = user?.locale ?? fallback;
    const fmt = (d: Date | null) =>
      d
        ? new Intl.DateTimeFormat(L === 'tr' ? 'tr-TR' : 'en-GB', {
            dateStyle: 'short',
            timeZone: 'Europe/Istanbul',
          }).format(d)
        : '';
    const fmtDay = (s: string | null) => (s ? fmt(new Date(`${s}T12:00:00Z`)) : '');
    const blocks = [
      {
        table: {
          columns: [
            { label: t(L, 'reports.monthly.elevator'), width: 3 },
            { label: t(L, 'reports.monthly.maintenance'), width: 2 },
            { label: t(L, 'reports.monthly.technician'), width: 2.4 },
            { label: t(L, 'reports.monthly.notOk'), width: 1.2, align: 'right' as const },
            { label: t(L, 'reports.monthly.faults'), width: 1, align: 'right' as const },
            { label: t(L, 'reports.monthly.trapped'), width: 1.2, align: 'right' as const },
            { label: t(L, 'reports.monthly.label'), width: 2.4 },
            { label: t(L, 'reports.monthly.openDefects'), width: 1.3, align: 'right' as const },
          ],
          rows: data.elevators.map((e) => [
            `${e.name}${e.code ? ` (${e.code})` : ''}`,
            e.maintenance
              ? `${fmt(e.maintenance.completedAt)} ${e.maintenance.number ?? ''}`.trim()
              : t(L, 'reports.monthly.notDone'),
            e.maintenance?.technician ?? '',
            e.maintenance ? String(e.maintenance.notOkCount) : '',
            String(e.faults.length),
            String(e.trappedCount),
            `${label(L, 'inspections.labelColor', e.label.color)}${e.label.validUntil ? ` · ${fmtDay(e.label.validUntil)}` : ''}`,
            String(e.openDefects),
          ]),
        },
      },
    ] as Parameters<typeof renderReportPdf>[0]['blocks'];
    const faults = data.elevators.flatMap((e) => e.faults.map((f) => ({ e, f })));
    if (faults.length) {
      blocks.push({ heading: t(L, 'reports.monthly.faultList') });
      blocks.push({
        table: {
          columns: [
            { label: t(L, 'reports.monthly.date'), width: 1.4 },
            { label: t(L, 'reports.monthly.number'), width: 1.6 },
            { label: t(L, 'reports.monthly.elevator'), width: 2 },
            { label: t(L, 'reports.monthly.reason'), width: 4 },
            { label: t(L, 'reports.monthly.closedAt'), width: 1.6 },
          ],
          rows: faults.map(({ e, f }) => [
            fmt(f.createdAt),
            f.number,
            e.name,
            `${f.trapped ? `${t(L, 'reports.monthly.trappedMark')} ` : ''}${f.reason || label(L, 'faults.cause', f.cause)}`,
            f.resolvedAt ? fmt(f.resolvedAt) : label(L, 'faults.status', f.status),
          ]),
        },
      });
    }
    if (data.pendingQuotes.length) {
      blocks.push({ heading: t(L, 'reports.monthly.pendingQuotes') });
      blocks.push({
        table: {
          columns: [
            { label: t(L, 'reports.monthly.number'), width: 1.6 },
            { label: t(L, 'reports.monthly.quoteTitle'), width: 5 },
            { label: t(L, 'reports.monthly.validUntil'), width: 1.6 },
          ],
          rows: data.pendingQuotes.map((q) => [q.displayNumber, q.title, fmtDay(q.validUntil)]),
        },
      });
    }
    const buffer = await renderReportPdf({
      locale: L,
      company,
      title: t(L, 'reports.monthly.title'),
      lines: [data.building.name, data.building.customer.name, data.month],
      blocks,
      footer: t(L, 'reports.monthly.footer'),
    });
    // Ar-Ge tur 11: portal "Belgelerim" ZIP'i içindeki belge ayrı kayıt düşmez (ZIP tek satırdır).
    if (opts.audit !== false)
      await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'report.pdf',
        entityType: 'report',
        entityId: 'monthly-summary',
        after: {
          report: 'monthly-summary',
          filters: { buildingId: data.building.id, month: data.month },
          rows: data.elevators.length,
          personal: true,
          hasContact: false,
          hasCost: false,
          portal,
        },
        ip,
      }),
    );
    return { buffer, filename: `aylik-ozet_${data.month}.pdf` };
  }

  /** Ofis "Bu ayın özetini e-postala": bina yöneticisine (yoksa cari) e-posta, portal bağlantısıyla; ek yok. */
  async email(auth: AuthContext, buildingId: string, month: string, ip: string) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.read', 'building.read', 'maintenance.read']);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const b = await tx.building.findUnique({
        where: { id: buildingId },
        select: { id: true, name: true, archivedAt: true },
      });
      if (!b || b.archivedAt) throw Errors.notFound();
      const link = `${await this.notify.origin(auth.tenantId, tx)}/portal/reports/monthly?buildingId=${b.id}&month=${month}`;
      const [r] = await this.messages.enqueue(tx, auth.tenantId, {
        kind: 'MONTHLY_SUMMARY',
        channels: ['EMAIL'],
        target: { type: 'BUILDING_MANAGER', buildingId: b.id },
        params: { building: b.name, period: month, link },
        ref: { type: 'building', id: b.id },
        createdById: auth.userId,
        manual: true,
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'report.monthly_summary_email',
        entityType: 'building',
        entityId: b.id,
        after: { month, status: r?.status, skipReason: r?.skipReason ?? null },
        ip,
      });
      return { status: r?.status ?? 'SKIPPED', skipReason: r?.skipReason ?? null };
    });
  }
}

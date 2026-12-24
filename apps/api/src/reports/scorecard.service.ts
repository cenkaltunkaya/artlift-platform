import { Injectable } from '@nestjs/common';
import {
  elevatorScorecard,
  istanbulDate,
  istanbulRangeBounds,
  labelStatus,
  publicLabelStatus,
  LABEL_STATUSES,
  scorecardRange,
  splitMinutes,
  sumScorecards,
  type LabelStatus,
  type ScorecardMetrics,
  type ScorecardPeriod,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { customerScopeWhere } from '../field/assigned-scope.js';
import { PortalService } from '../portal/portal.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { dayOrNull, label, requireAll, t, toDay } from './report-common.js';
import { renderReportPdf, type PdfBlock } from './report.pdf.js';

/**
 * Ar-Ge tur 9 — müşteriye performans karnesi (cari × dönem, canlı sorgu). Müşteriye gider: fiyat, borç, maliyet, kâr,
 * iç not, teknisyen adı/telefonu bu veriye HİÇ girmez (select yalnız hesap için gereken alanları okur; dönen tip
 * yalnız sayı, oran, asansör kodu/adı, bina adı ve etiket durumudur). Hesap: `@artlift/shared` `elevatorScorecard`.
 */
export type Scorecard = Awaited<ReturnType<ScorecardService['build']>>;
/** Müşteriye giden karne (portal): iç kalite ölçüleri yok. */
export type CustomerScorecard = Awaited<ReturnType<ScorecardService['portalCard']>>;
type ElevatorCard = ScorecardMetrics & {
  id: string;
  code: string;
  name: string;
  building: { id: string; name: string };
  label: { color: string; validUntil: string | null; status: LabelStatus };
};

/** Firmanın iç kalite ölçüleri: müşteriye giden karnede (portal yanıtı ve portal PDF'i) yer almaz (ekran-portal-09). */
const INTERNAL_KEYS = ['forms', 'signedForms', 'photoForms', 'signedPercent', 'photoPercent'] as const;
type CustomerMetrics<M> = Omit<M, (typeof INTERNAL_KEYS)[number]>;
function stripInternal<M extends object>(m: M): CustomerMetrics<M> {
  const out = { ...m } as Record<string, unknown>;
  for (const k of INTERNAL_KEYS) delete out[k];
  return out as CustomerMetrics<M>;
}
/** Müşteri karnesi: imzalı / fotoğraflı form oranları çıkarılmış hâli. */
function forCustomer<S extends { totals: object; elevators: object[] }>(s: S) {
  return { ...s, totals: stripInternal(s.totals as S['totals']), elevators: (s.elevators as S['elevators'][number][]).map((e) => stripInternal(e)) };
}

@Injectable()
export class ScorecardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly portal: PortalService,
  ) {}

  async build(tx: Tx, tenantId: string, customer: { id: string; name: string }, period: ScorecardPeriod, buildingIds?: string[]) {
    const today = istanbulDate();
    const range = scorecardRange(period, today);
    const { start, end } = istanbulRangeBounds(range);
    const now = new Date();
    const targets = (await this.settings.faultSettings(tenantId)).targets;
    const due = Math.max(...(await this.settings.inspectionSettings(tenantId)).reminderDays);
    const elevators = await tx.elevator.findMany({
      where: {
        archivedAt: null,
        lifecycle: 'ACTIVE',
        building: { customerId: customer.id, archivedAt: null, ...(buildingIds ? { id: { in: buildingIds } } : {}) },
      },
      orderBy: [{ building: { name: 'asc' } }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        runState: true,
        createdAt: true,
        labelColor: true,
        labelValidUntil: true,
        building: { select: { id: true, name: true } },
        // İptal ve silinenler hariç; servis dışı süre dönem öncesinden taşan arızayı da ister.
        faults: {
          where: { status: { not: 'CANCELLED' }, deletedAt: null, createdAt: { lt: end } },
          orderBy: { createdAt: 'asc' },
          select: {
            status: true,
            trapped: true,
            urgent: true,
            cause: true,
            createdAt: true,
            arrivedAt: true,
            resolvedAt: true,
            postponedUntil: true,
            runState: true,
            priorRunState: true,
            officeClosedById: true,
            signatureFileId: true,
            photoFileIds: true,
            // Ar-Ge tur 11: yanıtlanmış memnuniyet anketinin puanı (yorum karneye girmez)
            survey: { select: { rating: true } },
          },
        },
        maintenances: {
          where: { deletedAt: null, period: { gte: toDay(range.from), lte: toDay(range.to) } },
          select: { period: true, status: true, completedAt: true, signatureFileId: true, photoFileIds: true },
        },
      },
    });
    const cards: ElevatorCard[] = elevators.map((e) => {
      const m = elevatorScorecard({
        elevatorCreatedAt: e.createdAt,
        runState: e.runState,
        start,
        end,
        now,
        targets,
        faults: e.faults.map((f) => ({
          status: f.status,
          trapped: f.trapped,
          urgent: f.urgent,
          cause: f.cause,
          createdAt: f.createdAt,
          arrivedAt: f.arrivedAt,
          resolvedAt: f.resolvedAt,
          runState: f.runState,
          priorRunState: f.priorRunState,
          officeClosed: !!f.officeClosedById,
          signed: !!f.signatureFileId,
          photo: f.photoFileIds.length > 0,
          surveyRating: f.survey?.rating ?? null,
        })),
        maintenances: e.maintenances.map((x) => ({
          period: dayOrNull(x.period)!,
          status: x.status,
          completedAt: x.completedAt,
          signed: !!x.signatureFileId,
          photo: x.photoFileIds.length > 0,
        })),
      });
      const validUntil = dayOrNull(e.labelValidUntil);
      return {
        id: e.id,
        code: e.code,
        name: e.name,
        building: { id: e.building.id, name: e.building.name },
        label: { color: e.labelColor, validUntil, status: publicLabelStatus(labelStatus(e.labelColor, validUntil, today, due).status) },
        ...m,
      };
    });
    const labels = Object.fromEntries(LABEL_STATUSES.map((s) => [s, cards.filter((c) => c.label.status === s).length])) as Record<LabelStatus, number>;
    return {
      customer: { id: customer.id, name: customer.name },
      period: { key: period, from: range.from, to: range.to },
      generatedAt: now,
      targets: { trappedMinutes: targets.trappedMinutes, urgentMinutes: targets.urgentMinutes, normalMinutes: targets.normalMinutes },
      totals: { ...sumScorecards(cards), elevators: cards.length, labels },
      elevators: cards,
    };
  }

  /** Panel: cari okuma + rapor okuma (teknisyende rapor izni yok → 403). Kapsam dışı / başka firma → 404. */
  async office(auth: AuthContext, customerId: string, period: ScorecardPeriod) {
    assertCompanyUser(auth);
    requireAll(auth, ['customer.read', 'report.read']);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findFirst({ where: { AND: [{ id: customerId }, await customerScopeWhere(tx, auth)] }, select: { id: true, name: true } });
      if (!c) throw Errors.notFound();
      return this.build(tx, auth.tenantId, c, period);
    });
  }

  /**
   * Portal: yalnız bina yöneticisi (`portal.report_monthly`; görevli/sakin 403). Karne yöneticinin kendi binalarındaki
   * asansörlerle sınırlıdır (cari yöneticisi carinin tüm binaları). Cari verilmezse yöneticinin ilk carisi; kapsamında
   * binası olmayan cari 404.
   */
  async portalCard(auth: AuthContext, customerId: string | undefined, period: ScorecardPeriod) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const sc = await this.portal.scope(tx, auth.userId);
      const buildings = sc.managerBuildingIds.length
        ? await tx.building.findMany({
            where: { id: { in: sc.managerBuildingIds }, archivedAt: null, ...(customerId ? { customerId } : {}) },
            orderBy: { name: 'asc' },
            select: { id: true, customer: { select: { id: true, name: true } } },
          })
        : [];
      const first = buildings[0];
      if (!first) throw Errors.notFound();
      const ids = buildings.filter((b) => b.customer.id === first.customer.id).map((b) => b.id);
      return forCustomer(await this.build(tx, auth.tenantId, first.customer, period, ids));
    });
  }

  /** Portal: yöneticinin karnesini görebileceği cariler (seçici için). */
  async portalCustomers(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const sc = await this.portal.scope(tx, auth.userId);
      if (!sc.managerBuildingIds.length) return [];
      const rows = await tx.building.findMany({
        where: { id: { in: sc.managerBuildingIds }, archivedAt: null },
        select: { customer: { select: { id: true, name: true } } },
      });
      const map = new Map(rows.map((r) => [r.customer.id, r.customer]));
      return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    });
  }

  async pdf(auth: AuthContext, data: Scorecard | CustomerScorecard, ip: string, portal: boolean, opts: { audit?: boolean } = {}) {
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const user = await this.prisma.tx(auth.tenantId, (tx) => tx.user.findUnique({ where: { id: auth.userId }, select: { locale: true } }));
    const L = user?.locale ?? s.defaultLocale;
    const k = (key: string, p: Record<string, string | number> = {}) => t(L, `reports.scorecard.${key}`, p);
    const fmtDay = (d: string | null) =>
      d ? new Intl.DateTimeFormat(L === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(`${d}T12:00:00Z`)) : '';
    const pct = (v: number | null, digits = 1) => (v === null ? '—' : `%${v.toLocaleString(L === 'tr' ? 'tr-TR' : 'en-GB', { maximumFractionDigits: digits })}`);
    const dur = (m: number | null) => {
      if (m === null) return '—';
      const x = splitMinutes(m);
      return x.hours ? k('hoursMinutes', { h: x.hours, m: x.minutes }) : k('minutes', { m: x.minutes });
    };
    const of = (n: number, d: number) => k('ofCount', { n, d });
    const rating = (v: number | null) => (v === null ? '—' : v.toLocaleString(L === 'tr' ? 'tr-TR' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
    const T = data.totals;
    // Müşteri karnesinde imzalı / fotoğraflı form oranı yoktur (ekran-portal-09); ofis karnesinde vardır.
    const full = 'signedPercent' in T ? (data as Scorecard) : null;
    const FT = full?.totals;
    // Sisteme gireli 30 gün olmamış asansörde oran yerine "henüz yeterli veri yok".
    const uptime = (m: { uptimePercent: number | null; uptimeInsufficient: boolean }) => (m.uptimeInsufficient ? k('uptimeInsufficient') : pct(m.uptimePercent, 2));
    const blocks: PdfBlock[] = [
      { heading: k('summary') },
      {
        pairs: [
          [k('elevators'), String(T.elevators)],
          [k('uptime'), `${uptime(T)} · ${k('downtime')}: ${dur(T.downtimeMinutes)}`],
          [k('faults'), `${T.faults}${T.userErrorFaults ? ` · ${k('userError')}: ${T.userErrorFaults}` : ''}`],
          [k('avgArrival'), dur(T.avgArrivalMinutes)],
          [k('targetRate'), `${pct(T.targetPercent)} (${of(T.targetOnTime, T.targetMeasured)})`],
          [k('trapped'), T.trappedFaults ? `${T.trappedFaults} · ${k('avgRescue')}: ${dur(T.avgTrappedArrivalMinutes)}` : '0'],
          [k('maintenanceOnTime'), `${pct(T.maintenanceOnTimePercent)} (${of(T.maintenanceOnTime, T.maintenanceDue)})`],
          ...(FT
            ? ([
                [k('signedForms'), `${pct(FT.signedPercent)} (${of(FT.signedForms, FT.forms)})`],
                [k('photoForms'), `${pct(FT.photoPercent)} (${of(FT.photoForms, FT.forms)})`],
              ] as [string, string][])
            : []),
          [k('survey'), T.surveyResponses ? k('surveyValue', { avg: rating(T.avgSurveyRating), n: T.surveyResponses }) : k('surveyNone')],
          [k('labels'), LABEL_STATUSES.filter((x) => T.labels[x]).map((x) => `${label(L, 'reports.scorecard.labelStatus', x)}: ${T.labels[x]}`).join(' · ') || '—'],
        ],
      },
      { heading: k('byElevator') },
      {
        table: {
          columns: [
            { label: k('elevator'), width: 3 },
            { label: k('uptimeShort'), width: 1.3, align: 'right' },
            { label: k('faultsShort'), width: 1, align: 'right' },
            { label: k('avgArrivalShort'), width: 1.4, align: 'right' },
            { label: k('targetShort'), width: 1.2, align: 'right' },
            { label: k('maintenanceShort'), width: 1.3, align: 'right' },
            ...(full ? [{ label: k('signedShort'), width: 1.1, align: 'right' as const }] : []),
            { label: k('surveyShort'), width: 1.1, align: 'right' },
            { label: k('labelShort'), width: 2.2 },
          ],
          rows: data.elevators.map((e, i) => [
            `${e.name} (${e.code})\n${e.building.name}`,
            uptime(e),
            String(e.faults),
            dur(e.avgArrivalMinutes),
            pct(e.targetPercent),
            pct(e.maintenanceOnTimePercent),
            ...(full ? [pct(full.elevators[i]!.signedPercent)] : []),
            e.surveyResponses ? `${rating(e.avgSurveyRating)} (${e.surveyResponses})` : '—',
            `${label(L, 'inspections.labelColor', e.label.color)}${e.label.validUntil ? ` · ${fmtDay(e.label.validUntil)}` : ''}`,
          ]),
        },
      },
      { note: k('definitions', { trapped: data.targets.trappedMinutes, urgent: data.targets.urgentMinutes, normal: data.targets.normalMinutes }) },
    ];
    const buffer = await renderReportPdf({
      locale: L,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      title: k('title'),
      lines: [data.customer.name, `${fmtDay(data.period.from)} – ${fmtDay(data.period.to)}`],
      blocks,
      footer: k('footer'),
    });
    // Ar-Ge tur 11: portal "Belgelerim" ZIP'i içindeki belge ayrı kayıt düşmez (ZIP tek satırdır).
    if (opts.audit !== false)
      await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'report.pdf',
        entityType: 'report',
        entityId: 'scorecard',
        after: { report: 'scorecard', filters: { customerId: data.customer.id, period: data.period.key }, rows: data.elevators.length, personal: false, hasContact: false, hasCost: false, portal },
        ip,
      }),
    );
    return { buffer, filename: `karne_${data.period.from}_${data.period.to}.pdf` };
  }
}

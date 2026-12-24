import { Injectable } from '@nestjs/common';
import { istanbulDate, type dashboardQuerySchema } from '@artlift/shared';
import type { z } from 'zod';
import { PrismaService } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { AttendanceService } from '../staff/attendance.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import type { Company } from '../account/account.pdf.js';
import { DashboardService, type Compared } from './dashboard.service.js';
import { ReportExportService } from './report-export.service.js';
import { fullName, requireAll, resolveRange, t } from './report-common.js';
import { renderReportPdf, type PdfBlock } from './report.pdf.js';

/**
 * Yönetim paneli PDF'i ve puantaj PDF'i (B.7). Panel PDF'inde yalnız sayılar: personel adı yok (personel özeti
 * PDF'e girmez), cari adı yalnız "en çok borçlu" satırında (yalnız yetkiliye). Her indirme `report.pdf` kaydı.
 */
@Injectable()
export class ReportPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly dashboard: DashboardService,
    private readonly attendance: AttendanceService,
    private readonly exports: ReportExportService,
  ) {}

  private async company(auth: AuthContext): Promise<{ locale: string; company: Company; userName: string }> {
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const u = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({
        where: { id: auth.userId },
        select: { locale: true, firstName: true, lastName: true },
      }),
    );
    return {
      locale: u.locale,
      userName: fullName(u),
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

  async dashboardPdf(auth: AuthContext, q: z.output<typeof dashboardQuerySchema>, ip: string) {
    assertCompanyUser(auth);
    requireAll(auth, ['report.dashboard']);
    const range = resolveRange(q);
    const d = await this.dashboard.compute(auth, range);
    const { locale: L, company } = await this.company(auth);
    const loc = L === 'tr' ? 'tr' : 'en';
    const money = (v: string | null | undefined) =>
      v === null || v === undefined ? '—' : formatMoney(v, loc, 'TRY');
    const num = (v: number | string | null | undefined) => (v === null || v === undefined ? '—' : String(v));
    const pct = (v: number | null | undefined) =>
      v === null || v === undefined ? '—' : `%${String(v).replace('.', loc === 'tr' ? ',' : '.')}`;
    const change = (v: number | null) =>
      v === null ? '—' : `${v > 0 ? '+' : ''}${String(v).replace('.', loc === 'tr' ? ',' : '.')}%`;
    const cmp = <T extends string | number | null>(c: Compared<T>, f: (v: T | null) => string) =>
      `${f(c.value)}  (${t(L, 'reports.pdf.vsPrevious')}: ${change(c.changePrevious)}, ${t(L, 'reports.pdf.vsPreviousYear')}: ${change(c.changePreviousYear)})`;
    const mins = (v: { avg: number | null; median: number | null }) =>
      `${num(v.avg)} / ${num(v.median)} ${t(L, 'reports.pdf.minutes')}`;

    const blocks: PdfBlock[] = [];
    if (d.money) {
      blocks.push({ heading: t(L, 'reports.pdf.money') });
      const pairs: [string, string][] = [
        [t(L, 'reports.pdf.revenue'), cmp(d.money.revenue, (v) => money(v as string | null))],
      ];
      if (d.money.payments)
        pairs.push([t(L, 'reports.pdf.payments'), cmp(d.money.payments, (v) => money(v as string | null))]);
      pairs.push([t(L, 'reports.pdf.openBalance'), money(d.money.openBalance.total)]);
      for (const [k, v] of Object.entries(d.money.openBalance.aging))
        pairs.push([`  ${t(L, `reports.aging.${k}`)}`, money(v as string)]);
      pairs.push([t(L, 'reports.pdf.staffCash'), money(d.money.staffCash.total)]);
      pairs.push([t(L, 'reports.pdf.toInvoice'), money(d.money.toInvoice.net)]);
      blocks.push({ pairs });
      if (d.money.openBalance.topDebtors.length) {
        blocks.push({
          table: {
            columns: [
              { label: t(L, 'reports.pdf.topDebtors'), width: 4 },
              { label: t(L, 'reports.pdf.amount'), width: 2, align: 'right' },
            ],
            rows: d.money.openBalance.topDebtors.map((x) => [x.customer.name, money(x.amount)]),
          },
        });
      }
    }
    if (d.maintenance) {
      blocks.push({ heading: t(L, 'reports.pdf.maintenance') });
      blocks.push({
        pairs: [
          [
            t(L, 'reports.pdf.completionRate'),
            cmp(d.maintenance.completionRate, (v) => pct(v as number | null)),
          ],
          [t(L, 'reports.pdf.completed'), `${d.maintenance.completed} / ${d.maintenance.total}`],
          [t(L, 'reports.pdf.unsigned'), pct(d.maintenance.unsignedRate)],
          [t(L, 'reports.pdf.qrSkipped'), pct(d.maintenance.qrSkippedRate)],
          [t(L, 'reports.pdf.far'), pct(d.maintenance.farRate)],
        ],
      });
    }
    if (d.faults) {
      blocks.push({ heading: t(L, 'reports.pdf.faults') });
      blocks.push({
        pairs: [
          [t(L, 'reports.pdf.opened'), cmp(d.faults.opened, num)],
          [t(L, 'reports.pdf.trapped'), cmp(d.faults.trapped, num)],
          [t(L, 'reports.pdf.claim'), mins(d.faults.claim)],
          [t(L, 'reports.pdf.arrival'), mins(d.faults.arrival)],
          [t(L, 'reports.pdf.arrivalTrapped'), mins(d.faults.arrivalTrapped)],
          [t(L, 'reports.pdf.resolution'), mins(d.faults.resolution)],
        ],
      });
    }
    if (d.quotes) {
      blocks.push({ heading: t(L, 'reports.pdf.quotes') });
      blocks.push({
        pairs: [
          [t(L, 'reports.pdf.sent'), cmp(d.quotes.sent, num)],
          [t(L, 'reports.pdf.sentAmount'), cmp(d.quotes.sentAmount, (v) => money(v as string | null))],
          [t(L, 'reports.pdf.conversion'), cmp(d.quotes.conversion, (v) => pct(v as number | null))],
          [
            t(L, 'reports.pdf.pendingQuotes'),
            `${d.quotes.pending.count} · ${money(d.quotes.pending.amount)}`,
          ],
        ],
      });
    }
    if (d.workOrders) {
      blocks.push({ heading: t(L, 'reports.pdf.workOrders') });
      blocks.push({
        pairs: [
          [t(L, 'reports.pdf.inProgress'), num(d.workOrders.open)],
          [t(L, 'reports.pdf.overdue'), num(d.workOrders.overdue)],
          [t(L, 'reports.pdf.delivered'), cmp(d.workOrders.delivered, num)],
        ],
      });
    }
    if (d.inspections) {
      blocks.push({ heading: t(L, 'reports.pdf.inspections') });
      blocks.push({
        pairs: [
          [t(L, 'reports.pdf.expiredLabels'), num(d.inspections.expired)],
          [t(L, 'reports.pdf.redYellow'), `${d.inspections.red} / ${d.inspections.yellow}`],
        ],
      });
    }
    if (d.stock || d.elevators) {
      blocks.push({ heading: t(L, 'reports.pdf.assets') });
      const pairs: [string, string][] = [];
      if (d.stock) {
        pairs.push([t(L, 'reports.pdf.critical'), num(d.stock.critical)]);
        if ('value' in d.stock && d.stock.value)
          pairs.push([t(L, 'reports.pdf.stockValue'), money(d.stock.value.total)]);
      }
      if (d.elevators) {
        pairs.push([t(L, 'reports.pdf.elevatorsActive'), num(d.elevators.active)]);
        pairs.push([t(L, 'reports.pdf.elevatorsInstalling'), num(d.elevators.installing)]);
        pairs.push([t(L, 'reports.pdf.elevatorsUncovered'), num(d.elevators.uncovered)]);
      }
      blocks.push({ pairs });
    }
    blocks.push({ note: t(L, 'reports.pdf.vatNote') });

    const buffer = await renderReportPdf({
      locale: L,
      company,
      title: t(L, 'reports.pdf.dashboardTitle'),
      lines: [`${range.from} – ${range.to}`, `${t(L, 'reports.pdf.printedOn')}: ${istanbulDate()}`],
      blocks,
      footer: t(L, 'reports.pdf.confidential'),
    });
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.exports.logExport(
        tx,
        auth,
        {
          report: 'dashboard',
          filters: { period: q.period, from: range.from, to: range.to },
          rows: null,
          personal: !!d.money,
          hasContact: false,
          hasCost: !!(d.stock && 'value' in d.stock),
          format: 'pdf',
        },
        ip,
        undefined,
        'report.pdf',
      ),
    );
    return { buffer, filename: `yonetim-paneli_${range.from}_${range.to}.pdf` };
  }

  /** Puantaj PDF'i (Aşama 12 B.4; mali müşavire): ay, kişi başına saatler. */
  async attendancePdf(auth: AuthContext, month: string, ip: string) {
    assertCompanyUser(auth);
    requireAll(auth, ['attendance.read']);
    const s = await this.attendance.summary(auth, month);
    const { locale: L, company } = await this.company(auth);
    const h = (m: number | null | undefined) =>
      m === null || m === undefined
        ? ''
        : (Math.round((m / 60) * 100) / 100).toFixed(2).replace('.', L === 'tr' ? ',' : '.');
    const buffer = await renderReportPdf({
      locale: L,
      company,
      title: t(L, 'reports.pdf.timesheetTitle'),
      lines: [month, `${t(L, 'reports.pdf.printedOn')}: ${istanbulDate()}`],
      blocks: [
        {
          table: {
            columns: [
              { label: t(L, 'reports.columns.person'), width: 3 },
              { label: t(L, 'reports.columns.workedHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.normalHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.overtimeHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.closedDayHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.holidayHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.calloutHours'), width: 1.3, align: 'right' },
              { label: t(L, 'reports.columns.leaveDays'), width: 1.1, align: 'right' },
              { label: t(L, 'reports.columns.locked'), width: 1, align: 'right' },
            ],
            rows: s.items.map((r) => [
              fullName(r.user),
              h(r.summary.workedMinutes),
              h(r.summary.normalMinutes),
              h(r.summary.overtimeMinutes),
              h(r.summary.closedDayMinutes),
              h(r.summary.holidayMinutes),
              h(r.summary.calloutMinutes),
              String(r.summary.leaveDays ?? ''),
              t(L, r.locked ? 'common.yes' : 'common.no'),
            ]),
          },
        },
        { note: t(L, 'reports.pdf.timesheetNote') },
      ],
      footer: t(L, 'reports.pdf.confidential'),
    });
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.exports.logExport(
        tx,
        auth,
        {
          report: 'attendance-summary',
          filters: { month },
          rows: s.items.length,
          personal: true,
          hasContact: false,
          hasCost: false,
          format: 'pdf',
        },
        ip,
        undefined,
        'report.pdf',
      ),
    );
    return { buffer, filename: `puantaj_${month}.pdf` };
  }
}

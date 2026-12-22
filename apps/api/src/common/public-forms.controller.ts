import { Controller, Get, HttpStatus, Logger, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DEFAULT_CHECKLIST, type CheckResult } from '@artlift/shared';
import { AccountPdfService } from '../account/account-pdf.service.js';
import { renderReceiptPdf } from '../account/account.pdf.js';
import { PrismaService } from '../db/prisma.service.js';
import { FaultPdfService } from '../faults/fault-pdf.service.js';
import { renderFaultPdf } from '../faults/fault.pdf.js';
import { MaintenancePdfService } from '../maintenance/maintenance-pdf.service.js';
import { renderMaintenancePdf, type MaintenancePdfData } from '../maintenance/maintenance.pdf.js';
import { SettingsService } from '../settings/settings.service.js';
import { WorkOrderPdfService } from '../work-orders/work-order-pdf.service.js';
import { renderWorkOrderPdf } from '../work-orders/work-order.pdf.js';
import { AppError } from './errors.js';
import { faultView, maintenanceView, receiptView, workOrderView, type FormView } from './form-view.js';
import { CurrentTenant, Public, type TenantContext } from './request.js';
import { sendPdf } from './send-file.js';

/**
 * Mesaj şablonu denemesindeki örnek bağlantı (/f/ornek-bakim-formu). Gerçek bir kayda bağlı değildir;
 * firmanın bilgileriyle örnek bir bakım formu gösterir (Cenk 23.12.2026: denemedeki bağlantı "bulunamadı" veriyordu).
 */
export const SAMPLE_FORM_TOKEN = 'ornek-bakim-formu';
const TOKEN = /^[A-Za-z0-9_-]{16,40}$/;

type Kind = FormView['kind'];
type Loaded = { kind: Kind; filename: string; pdf: () => Promise<Buffer>; view: () => FormView };

/**
 * SMS/e-postayla giden form bağlantısı (/f/<anahtar>). Oturum gerekmez; anahtar tahmin edilemez ve yalnız
 * tamamlanmış kaydın müşteriye giden hâlini (ücretsiz) açar.
 * - /f/<anahtar>: telefonda okunur sayfaya (/belge/<anahtar>) yönlendirir.
 * - /f/<anahtar>/pdf: A4 PDF.  - /f/<anahtar>/view: sayfanın verisi.
 * Bulunamayan, silinen veya tamamlanmamış kayıt NOT_FOUND verir; başka hata gizlenmez, kayda yazılır.
 */
@Controller('public/forms')
export class PublicFormsController {
  private readonly logger = new Logger('Form bağlantısı');

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly maintenancePdf: MaintenancePdfService,
    private readonly faultPdf: FaultPdfService,
    private readonly workOrderPdf: WorkOrderPdfService,
    private readonly accountPdf: AccountPdfService,
  ) {}

  @Public()
  @Get(':token')
  open(@Param('token') token: string, @Res() res: Response) {
    if (!TOKEN.test(token)) throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND');
    res.redirect(302, `/belge/${token}`);
  }

  @Public()
  @Get(':token/view')
  async view(@CurrentTenant() tenant: TenantContext, @Param('token') token: string) {
    const r = await this.load(tenant.id, token);
    return r.view();
  }

  @Public()
  @Get(':token/pdf')
  async pdf(@CurrentTenant() tenant: TenantContext, @Param('token') token: string, @Res() res: Response) {
    const r = await this.load(tenant.id, token);
    sendPdf(res, await this.guard(token, r.pdf), r.filename);
  }

  /** Anahtarın hangi kayda ait olduğu önce bulunur; böylece çizimdeki gerçek bir hata "bulunamadı" diye gizlenmez. */
  private async load(tenantId: string, token: string): Promise<Loaded> {
    if (!TOKEN.test(token)) throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND');
    if (token === SAMPLE_FORM_TOKEN) {
      const d = await this.sample(tenantId);
      return { kind: 'maintenance', filename: `${d.number}.pdf`, pdf: () => renderMaintenancePdf(d), view: () => ({ ...maintenanceView(d), sample: true }) };
    }
    const kind = await this.prisma.tx(tenantId, async (tx): Promise<Kind | null> => {
      const where = { publicToken: token };
      if (await tx.maintenance.findUnique({ where, select: { id: true } })) return 'maintenance';
      if (await tx.fault.findUnique({ where, select: { id: true } })) return 'fault';
      if (await tx.workOrder.findUnique({ where, select: { id: true } })) return 'workOrder';
      if (await tx.payment.findUnique({ where, select: { id: true } })) return 'receipt';
      return null;
    });
    if (!kind) throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND');
    // Kayıt var ama silinmiş/tamamlanmamış: servisler NOT_FOUND verir (müşteri sayfasında "geçerli değil").
    const data = await this.guard(token, async () => {
      switch (kind) {
        case 'maintenance': {
          const d = await this.maintenancePdf.publicData(tenantId, token);
          return { filename: `${d.number}.pdf`, pdf: () => renderMaintenancePdf(d), view: () => maintenanceView(d) };
        }
        case 'fault': {
          const d = await this.faultPdf.publicData(tenantId, token);
          return { filename: `${d.number}.pdf`, pdf: () => renderFaultPdf(d), view: () => faultView(d) };
        }
        case 'workOrder': {
          const d = await this.workOrderPdf.data(tenantId, { publicToken: token });
          return { filename: `${d.number}.pdf`, pdf: () => renderWorkOrderPdf(d), view: () => workOrderView(d) };
        }
        case 'receipt': {
          const d = await this.accountPdf.receiptData(tenantId, { publicToken: token });
          return { filename: `${d.number}.pdf`, pdf: () => renderReceiptPdf(d), view: () => receiptView(d) };
        }
      }
    });
    return { kind, ...data };
  }

  private async guard<T>(token: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppError && e.getStatus() === HttpStatus.NOT_FOUND) throw e;
      this.logger.error(`Form açılamadı (${token.slice(0, 4)}…): ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      throw e;
    }
  }

  /** Örnek bakım formu: firmanın adı/logosu/rengiyle, uydurma bina ve teknisyenle. */
  private async sample(tenantId: string): Promise<MaintenancePdfData> {
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    const answers: Record<string, CheckResult> = {};
    for (const g of DEFAULT_CHECKLIST) for (const it of g.items) answers[it.id] = g.id === 'hyd' || g.id === 'mrl' ? 'NA' : 'OK';
    answers['car-5'] = 'FAULT';
    const done = new Date();
    const started = new Date(done.getTime() - 45 * 60_000);
    const sample = s.defaultLocale === 'tr';
    return {
      locale: s.defaultLocale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, logo, color: s.primaryColor },
      number: 'BK-ÖRNEK',
      period: new Intl.DateTimeFormat(sample ? 'tr-TR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' }).format(done),
      startedAt: started,
      completedAt: done,
      customer: sample ? 'Yıldız Apt. Yönetimi' : 'Sample Residence',
      building: sample ? 'Yıldız Apartmanı' : 'Sample Residence',
      address: sample ? 'Nilüfer, Bursa' : 'Nilufer, Bursa',
      elevator: { name: sample ? 'A Blok' : 'Block A', code: 'AL-00000', identityNo: null, type: sample ? 'İnsan' : 'Passenger' },
      technician: sample ? 'Örnek Teknisyen' : 'Sample Technician',
      checklist: DEFAULT_CHECKLIST,
      answers,
      parts: [],
      note: '',
      signature: null,
      signerName: '',
      signatureMissingReason: '',
    };
  }
}

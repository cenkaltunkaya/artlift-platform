import { Injectable } from '@nestjs/common';
import type { Checklist, CheckResult } from '@artlift/shared';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { MaintenanceService } from './maintenance.service.js';
import { pdfMessages, renderMaintenancePdf, type MaintenancePdfData } from './maintenance.pdf.js';
import { shortPersonName } from '../common/person-name.js';

@Injectable()
export class MaintenancePdfService {
  constructor(
    private readonly maintenance: MaintenanceService,
    private readonly settings: SettingsService,
  ) {}

  async render(auth: AuthContext, id: string) {
    return this.renderRecord(auth.tenantId, await this.maintenance.get(auth, id));
  }

  /** `shortNames`: sakine giden formda teknisyen ve imzalayanın adı ekrandaki gibi kısaltılır ("Emre K."). */
  async renderInternal(tenantId: string, id: string, opts: { shortNames?: boolean } = {}) {
    return this.renderRecord(tenantId, await this.maintenance.getInternal(tenantId, id), opts);
  }

  /** Yöneticiye SMS ile giden bağlantı. */
  async renderPublic(tenantId: string, token: string) {
    return this.renderRecord(tenantId, await this.maintenance.getByPublicToken(tenantId, token));
  }

  /** SMS bağlantısı: PDF ile aynı veri (telefonda okunur sayfa bundan kurulur). */
  async publicData(tenantId: string, token: string) {
    return this.data(tenantId, await this.maintenance.getByPublicToken(tenantId, token));
  }

  private async renderRecord(tenantId: string, m: Awaited<ReturnType<MaintenanceService['get']>>, opts: { shortNames?: boolean } = {}) {
    const d = await this.data(tenantId, m, opts);
    return { buffer: await renderMaintenancePdf(d), filename: `${m.number}.pdf` };
  }

  private async data(tenantId: string, m: Awaited<ReturnType<MaintenanceService['get']>>, opts: { shortNames?: boolean } = {}): Promise<MaintenancePdfData> {
    const name = (full: string) => (opts.shortNames ? shortPersonName(full) : full);
    if (m.status !== 'COMPLETED') throw Errors.conflict('MAINTENANCE_NOT_COMPLETED');
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    const signature = m.signatureFileId ? await this.maintenance.readFile(tenantId, m.signatureFileId) : null;
    const t = pdfMessages(s.defaultLocale);
    const b = m.elevator.building;
    return {
      locale: s.defaultLocale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: m.number!,
      period: m.period,
      startedAt: m.startedAt!,
      completedAt: m.completedAt!,
      customer: b.customer.name,
      building: b.name,
      address: [b.address, b.district, b.city].filter(Boolean).join(', '),
      elevator: { name: m.elevator.name, code: m.elevator.code, identityNo: m.elevator.identityNo, type: t[`type_${m.elevator.type}`] ?? m.elevator.type },
      technician: m.performedBy ? name(`${m.performedBy.firstName} ${m.performedBy.lastName}`) : '—',
      checklist: (m.checklist ?? []) as Checklist,
      answers: (m.answers ?? {}) as Record<string, CheckResult>,
      parts: (m.parts ?? []) as { name: string; quantity: number; unit?: string | null }[],
      note: m.note,
      signature: signature && (signature.mime === 'image/png' || signature.mime === 'image/jpeg') ? signature.buffer : null,
      signerName: name(m.signerName),
      signatureMissingReason: m.signatureMissingReason,
    };
  }
}

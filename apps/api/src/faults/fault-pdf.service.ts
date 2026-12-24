import { Injectable } from '@nestjs/common';
import type { Checklist } from '@artlift/shared';
import { Errors } from '../common/errors.js';
import { shortPersonName } from '../common/person-name.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { pdfMessages } from '../maintenance/maintenance.pdf.js';
import { FaultService } from './fault.service.js';
import { renderFaultPdf, type FaultPdfData } from './fault.pdf.js';

export { shortPersonName };

@Injectable()
export class FaultPdfService {
  constructor(
    private readonly faults: FaultService,
    private readonly settings: SettingsService,
    private readonly files: MaintenanceService,
  ) {}

  async render(auth: AuthContext, id: string) {
    return this.renderRecord(auth.tenantId, await this.faults.get(auth, id));
  }

  /** `shortNames`: sakine giden formda kişi adları ekrandaki gibi kısaltılır ("Emre K."); bildirenin adı/telefonu formda hiç yoktur. */
  async renderInternal(tenantId: string, id: string, opts: { shortNames?: boolean } = {}) {
    return this.renderRecord(tenantId, await this.faults.getInternal(tenantId, id), opts);
  }

  async renderPublic(tenantId: string, token: string) {
    return this.renderRecord(tenantId, await this.faults.getByPublicToken(tenantId, token));
  }

  /** SMS bağlantısı: PDF ile aynı veri (telefonda okunur sayfa bundan kurulur). */
  async publicData(tenantId: string, token: string) {
    return this.data(tenantId, await this.faults.getByPublicToken(tenantId, token));
  }

  private async renderRecord(tenantId: string, f: Awaited<ReturnType<FaultService['getInternal']>>, opts: { shortNames?: boolean } = {}) {
    const d = await this.data(tenantId, f, opts);
    return { buffer: await renderFaultPdf(d), filename: `${f.number}.pdf` };
  }

  private async data(tenantId: string, f: Awaited<ReturnType<FaultService['getInternal']>>, opts: { shortNames?: boolean } = {}): Promise<FaultPdfData> {
    const name = (full: string) => (opts.shortNames ? shortPersonName(full) : full);
    if (f.status !== 'RESOLVED') throw Errors.conflict('FAULT_NOT_RESOLVED');
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    const sig = f.signatureFileId ? await this.files.readFile(tenantId, f.signatureFileId) : null;
    const t = pdfMessages(s.defaultLocale);
    const b = f.elevator.building;
    return {
      locale: s.defaultLocale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: f.number,
      openedAt: f.createdAt,
      arrivedAt: f.arrivedAt,
      resolvedAt: f.resolvedAt!,
      customer: b.customer.name,
      building: b.name,
      address: [b.address, b.district, b.city].filter(Boolean).join(', '),
      elevator: { name: f.elevator.name, code: f.elevator.code, identityNo: f.elevator.identityNo, type: t[`type_${f.elevator.type}`] ?? f.elevator.type },
      technician: f.assignee ? name(`${f.assignee.firstName} ${f.assignee.lastName}`) : '—',
      description: f.description,
      checklist: (f.checklist ?? []) as Checklist,
      faultyItems: f.faultyItems,
      runState: f.runState ?? 'WORKING',
      cause: f.cause ?? '',
      parts: (f.parts ?? []) as { name: string; quantity: number; unit?: string | null }[],
      note: f.note,
      signature: sig && (sig.mime === 'image/png' || sig.mime === 'image/jpeg') ? sig.buffer : null,
      signerName: name(f.signerName),
    };
  }
}

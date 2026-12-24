import { Injectable } from '@nestjs/common';
import { dayOrNull } from '../contracts/common.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { StorageService } from '../storage/storage.service.js';
import { inspectionView } from './views.js';
import { renderWorkOrderPdf, type WorkOrderPdfData } from './work-order.pdf.js';
import { WorkOrderService } from './work-order.service.js';

/** Teslim tutanağı PDF'i. Kapsam: ofis/ekip (get), portal (assertPortalDelivered) veya SMS bağlantısı (public token). */
@Injectable()
export class WorkOrderPdfService {
  constructor(
    private readonly workOrders: WorkOrderService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  async render(auth: AuthContext, id: string) {
    await this.workOrders.get(auth, id); // kapsam denetimi (teknisyen yalnız ekibindeki iş)
    return this.renderFor(auth.tenantId, { id });
  }

  async renderPortal(auth: AuthContext, id: string) {
    await this.workOrders.assertPortalDelivered(auth, id);
    return this.renderFor(auth.tenantId, { id });
  }

  /** E-posta eki (giden kutusu işçisi; kapsam kaydı yazan işlemde denetlendi). */
  renderInternal(tenantId: string, id: string) {
    return this.renderFor(tenantId, { id });
  }

  renderPublic(tenantId: string, token: string) {
    return this.renderFor(tenantId, { publicToken: token });
  }

  private async renderFor(tenantId: string, where: { id: string } | { publicToken: string }) {
    const data = await this.data(tenantId, where);
    return { buffer: await renderWorkOrderPdf(data), filename: `${data.number}.pdf` };
  }

  /** PDF'e giden veri (testte "fiyat/maliyet/iç not yok" denetimi için ayrı). */
  async data(tenantId: string, where: { id: string } | { publicToken: string }): Promise<WorkOrderPdfData> {
    const { w, elevators, signature, deliveredBy } = await this.workOrders.deliveryData(tenantId, where);
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    let sig: Buffer | null = null;
    if (signature && (signature.mime === 'image/png' || signature.mime === 'image/jpeg')) {
      const chunks: Buffer[] = [];
      for await (const c of this.storage.read(signature.storageKey)) chunks.push(c as Buffer);
      sig = Buffer.concat(chunks);
    }
    const ins = inspectionView(w);
    const b = w.building;
    return {
      locale: s.defaultLocale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: w.number,
      type: w.type,
      title: w.title,
      customer: w.customer.name,
      building: b.name,
      address: [b.address, b.district, b.city].filter(Boolean).join(', '),
      elevators,
      startedAt: w.startedAt,
      completedAt: w.completedAt,
      deliveredAt: w.deliveredAt!,
      warrantyUntil: dayOrNull(w.warrantyUntil),
      steps: w.steps.map((st) => ({ title: st.title, source: st.source, status: st.status as 'TODO' | 'DONE' | 'NOT_NEEDED', reason: st.reason })),
      customerTasks: w.customerTasks.map((c) => ({ title: c.title, status: c.status as 'PENDING' | 'DONE' })),
      inspection: ins
        ? {
            items: ins.items,
            override: Boolean(ins.override),
            notifiedBody: ins.notifiedBody ? { date: ins.notifiedBody.date, bodyName: ins.notifiedBody.bodyName ?? '', result: ins.notifiedBody.result } : null,
          }
        : null,
      deliveredBy: deliveredBy ? `${deliveredBy.firstName} ${deliveredBy.lastName}` : '—',
      receiverName: w.receiverName,
      signature: sig,
      signatureMissingReason: w.signatureMissingReason,
    };
  }
}

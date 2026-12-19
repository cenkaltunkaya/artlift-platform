import { Injectable } from '@nestjs/common';
import { Errors } from '../common/errors.js';
import { SettingsService } from '../settings/settings.service.js';
import { QuoteService } from './quote.service.js';
import { renderQuotePdf, type QuotePdfData } from './quote.pdf.js';

/**
 * Müşteri teklif PDF'i. Veri maliyetsiz müşteri görünümünden (portal DTO) üretilir; iç maliyet ve kâr
 * bu belgeye hiçbir yoldan giremez. Arapça seçili firmada şimdilik İngilizce basılır (diğer PDF'ler gibi).
 */
@Injectable()
export class QuotePdfService {
  constructor(
    private readonly quotes: QuoteService,
    private readonly settings: SettingsService,
  ) {}

  /** PDF'e girecek veri (testte iç alan olmadığını doğrulamak için ayrıca çağrılabilir). */
  async data(tenantId: string, id: string): Promise<QuotePdfData> {
    const v = await this.quotes.customerView(tenantId, id);
    const q = v.quote;
    if (q.status === 'CANCELLED') throw Errors.conflict('QUOTE_CLOSED');
    const s = await this.settings.get(tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    const b = v.building;
    return {
      locale: s.defaultLocale,
      draft: q.status === 'DRAFT',
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      displayNumber: q.displayNumber,
      type: q.type,
      date: q.sentAt ?? v.createdAt,
      validUntil: q.validUntil,
      title: q.title,
      customer: { name: v.customer.name, address: v.customer.address, taxNumber: v.customer.taxNumber, taxOffice: v.customer.taxOffice },
      building: b ? { name: b.name, address: [b.address, b.district, b.city].filter(Boolean).join(', ') } : null,
      elevators: v.elevators.map((e) => ({ code: e.code, name: e.name, building: e.building.name })),
      currency: q.currency,
      lines: q.lines.map((l) => ({ name: l.name, description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, lineDiscount: l.lineDiscount, vatRate: l.vatRate, amount: l.amount, elevator: l.elevator })),
      totals: q.totals,
      note: q.note,
      terms: q.terms,
      en81Items: q.en81Items.map((i) => ({ group: i.group, title: i.title, description: i.description, color: i.color, note: i.note, elevator: i.elevator ? { code: i.elevator.code, name: i.elevator.name } : null })),
      customerTasks: q.customerTasks.map((x) => x.title),
    };
  }

  async render(tenantId: string, id: string) {
    const d = await this.data(tenantId, id);
    const buffer = await renderQuotePdf(d);
    return { buffer, filename: `${d.displayNumber.replace(/\s*\/\s*/g, '-').replace(/\./g, '')}.pdf` };
  }
}

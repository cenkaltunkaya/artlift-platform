import { Injectable } from '@nestjs/common';
import { calculateCharge } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import { SettingsService } from '../settings/settings.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { dayOrNull, dayText, priceAt, today } from './common.js';
import { renderContractPdf, type ContractPdfData } from './contract.pdf.js';

const join = (...parts: (string | null | undefined)[]) => parts.map((p) => p?.trim()).filter(Boolean).join(', ');

/**
 * Sözleşme PDF'i (Ar-Ge tur 8). Veri kendi seçimiyle okunur ve yalnız müşteriye gidebilecek alanları taşır:
 * iç maliyet, kâr ve Liftdesk aktarım verisi (`importData`) hiç seçilmez. Yönetmelik gereği her asansörün
 * kodu, kimlik (tescil) numarası ve adresi basılır.
 */
@Injectable()
export class ContractPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async data(tenantId: string, id: string): Promise<ContractPdfData> {
    const c = await this.prisma.tx(tenantId, (tx) =>
      tx.contract.findUnique({
        where: { id },
        select: {
          number: true,
          status: true,
          startDate: true,
          endDate: true,
          autoRenew: true,
          paymentNote: true,
          terms: true,
          activatedAt: true,
          createdAt: true,
          terminatedOn: true,
          customer: { select: { name: true, address: true, district: true, city: true, taxOffice: true, taxNumber: true, phone: true, addVat: true, defaultWithholdingTenths: true } },
          elevators: {
            where: { removedOn: null },
            select: {
              elevator: { select: { code: true, identityNo: true, name: true, building: { select: { name: true, address: true, district: true, city: true } } } },
              prices: { select: { validFrom: true, monthlyPrice: true, currency: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    );
    if (!c) throw Errors.notFound();
    const s = await this.settings.get(tenantId);
    const vatRate = (await this.settings.quoteSettings(tenantId)).defaultVatRate;
    const logo = s.logoFileId ? await this.settings.logoBuffer(tenantId) : null;
    const start = dayText(c.startDate);
    const end = dayText(c.endDate);
    // Fiyatın okunduğu gün: bugün, sözleşme aralığına kıstırılmış (taslakta başlangıç, bitmişte son gün).
    const now = today();
    const ref = now < start ? start : now > end ? end : now;
    let total = new Prisma.Decimal(0);
    let currency = 'TRY';
    const elevators = c.elevators.map((ce) => {
      const p = priceAt(ce.prices, ref);
      if (p) {
        total = total.plus(p.monthlyPrice);
        currency = p.currency;
      }
      const b = ce.elevator.building;
      return {
        code: ce.elevator.code,
        identityNo: ce.elevator.identityNo?.trim() || null,
        name: ce.elevator.name,
        building: b.name,
        address: join(b.address, b.district, b.city),
        monthlyPrice: p ? p.monthlyPrice.toFixed(2) : null,
      };
    });
    const charge = calculateCharge({ amount: total.toFixed(2), vatRate, addVat: c.customer.addVat, withholdingTenths: c.customer.defaultWithholdingTenths });
    return {
      locale: s.defaultLocale,
      status: c.status,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: c.number,
      date: c.activatedAt ?? c.createdAt,
      startDate: start,
      endDate: end,
      terminatedOn: dayOrNull(c.terminatedOn),
      autoRenew: c.autoRenew,
      customer: {
        name: c.customer.name,
        address: join(c.customer.address, c.customer.district, c.customer.city) || null,
        taxOffice: c.customer.taxOffice,
        taxNumber: c.customer.taxNumber,
        phone: c.customer.phone,
      },
      elevators,
      currency,
      totals: {
        monthly: total.toFixed(2),
        addVat: c.customer.addVat,
        vatRate: charge.vatRate,
        net: charge.net,
        vat: charge.vat,
        withholdingTenths: charge.withholdingTenths,
        withholding: charge.withholding,
        payable: charge.total,
      },
      paymentNote: c.paymentNote,
      terms: c.terms,
    };
  }

  async render(tenantId: string, id: string) {
    const d = await this.data(tenantId, id);
    const buffer = await renderContractPdf(d);
    return { buffer, filename: `${d.number}.pdf` };
  }
}

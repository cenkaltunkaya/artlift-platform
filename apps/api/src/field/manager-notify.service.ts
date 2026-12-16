import { Inject, Injectable, Logger } from '@nestjs/common';
import { SMS_PROVIDER, type SmsProvider } from '../auth/sms/sms.provider.js';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { fieldSms, type SmsKind } from './sms-texts.js';

export const dateText = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);

/**
 * Sahadan müşteriye ve personele giden SMS'ler. Gönderim hatası kaydı bozmaz; loga ve
 * işlem geçmişine yazılır. Carinin "SMS gönderilsin" ayarı kapalıysa müşteriye SMS gitmez.
 */
@Injectable()
export class ManagerNotifyService {
  private readonly logger = new Logger('Bildirim');

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Firmanın panel adresi: tanımlı alan adı, yoksa ilk izinli web adresi. */
  async origin(tenantId: string) {
    const t = await this.prisma.client.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { domains: true } });
    return t.domains[0] ? `https://${t.domains[0]}` : this.env.WEB_ORIGINS.split(',')[0]!.trim();
  }

  /** Personele (nöbetçi, yetkililer) SMS. */
  async toStaff(tenantId: string, userIds: string[], kind: SmsKind, params: Record<string, string>) {
    if (!userIds.length) return 0;
    const s = await this.settings.get(tenantId);
    const users = await this.prisma.tx(tenantId, (tx) => tx.user.findMany({ where: { id: { in: [...new Set(userIds)] }, status: 'ACTIVE', archivedAt: null }, select: { phone: true } }));
    let sent = 0;
    for (const u of users) {
      try {
        await this.sms.send(u.phone, fieldSms(kind, s.defaultLocale, { company: s.companyName, ...params }));
        sent++;
      } catch (e) {
        this.logger.error(`${kind} SMS gönderilemedi: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Tek bir telefona SMS (portal kaydı onayı gibi). Hata kaydı bozmaz. */
  async toPhone(tenantId: string, phone: string, kind: SmsKind, params: Record<string, string>) {
    try {
      const s = await this.settings.get(tenantId);
      await this.sms.send(phone, fieldSms(kind, s.defaultLocale, { company: s.companyName, ...params }));
    } catch (e) {
      this.logger.error(`${kind} SMS gönderilemedi: ${(e as Error).message}`);
    }
  }

  /** Bina yöneticisinin (yoksa carinin) telefonu; cari SMS'i kapattıysa null. */
  private async managerPhone(tenantId: string, buildingId: string) {
    const b = await this.prisma.tx(tenantId, (tx) =>
      tx.building.findUnique({ where: { id: buildingId }, select: { name: true, managerPhone: true, customer: { select: { phone: true, smsEnabled: true } } } }),
    );
    if (!b || !b.customer.smsEnabled) return null;
    const phone = b.managerPhone ?? b.customer.phone;
    return phone ? { phone, building: b.name } : null;
  }

  /**
   * Bina yöneticisine (yoksa cariye) SMS; carinin SMS ayarı kapalıysa veya cari aday ise gönderilmez.
   * Parametrelere bina adı ve firma adı eklenir; tarih için `date` verilirse firmanın diline göre biçimlenir.
   * Dönen değer: gönderilen telefon veya null. Hata kaydı bozmaz.
   */
  async toBuildingManager(tenantId: string, buildingId: string, kind: SmsKind, params: Record<string, string>, date?: Date): Promise<string | null> {
    try {
      const b = await this.prisma.tx(tenantId, (tx) =>
        tx.building.findUnique({ where: { id: buildingId }, select: { name: true, managerPhone: true, customer: { select: { phone: true, smsEnabled: true, status: true } } } }),
      );
      if (!b || !b.customer.smsEnabled || b.customer.status !== 'ACTIVE') return null;
      const phone = b.managerPhone ?? b.customer.phone;
      if (!phone) return null;
      const s = await this.settings.get(tenantId);
      await this.sms.send(phone, fieldSms(kind, s.defaultLocale, { company: s.companyName, building: b.name, ...(date ? { date: dateText(date, s.defaultLocale) } : {}), ...params }));
      return phone;
    } catch (e) {
      this.logger.error(`${kind} SMS gönderilemedi: ${(e as Error).message}`);
      return null;
    }
  }

  /** İmza alınamayan bakım/arızada yöneticiye forma bağlantıyla SMS. */
  async unsignedForm(tenantId: string, kind: 'maintenance' | 'fault', id: string) {
    try {
      const rec =
        kind === 'maintenance'
          ? await this.prisma.tx(tenantId, (tx) =>
              tx.maintenance.findUnique({ where: { id }, select: { number: true, completedAt: true, publicToken: true, elevator: { select: { buildingId: true } } } }),
            )
          : await this.prisma.tx(tenantId, (tx) =>
              tx.fault.findUnique({ where: { id }, select: { number: true, resolvedAt: true, publicToken: true, elevator: { select: { buildingId: true } } } }),
            );
      if (!rec?.publicToken) return;
      const target = await this.managerPhone(tenantId, rec.elevator.buildingId);
      if (!target) return;
      const s = await this.settings.get(tenantId);
      const when = 'completedAt' in rec ? rec.completedAt : rec.resolvedAt;
      const link = `${await this.origin(tenantId)}/f/${rec.publicToken}`;
      const text = fieldSms(kind === 'maintenance' ? 'MAINTENANCE_UNSIGNED' : 'FAULT_UNSIGNED', s.defaultLocale, {
        company: s.companyName,
        building: target.building,
        number: rec.number ?? '',
        date: dateText(when ?? new Date(), s.defaultLocale),
        link,
      });
      await this.sms.send(target.phone, text);
      await this.prisma.tx(tenantId, async (tx) => {
        if (kind === 'maintenance') await tx.maintenance.update({ where: { id }, data: { managerSmsAt: new Date() } });
        else await tx.fault.update({ where: { id }, data: { managerSmsAt: new Date() } });
        await this.audit.log(tx, { tenantId, action: `${kind}.manager_sms`, entityType: kind, entityId: id, after: { phone: target.phone } });
      });
    } catch (e) {
      this.logger.error(`İmzasız form SMS'i gönderilemedi (${kind} ${id}): ${(e as Error).message}`);
    }
  }

  /** Mahsur kalmalı arıza üstlenilince yöneticiye "ekip yolda". */
  async onTheWay(tenantId: string, faultId: string) {
    try {
      const f = await this.prisma.tx(tenantId, (tx) => tx.fault.findUnique({ where: { id: faultId }, select: { number: true, elevator: { select: { buildingId: true } } } }));
      if (!f) return;
      const target = await this.managerPhone(tenantId, f.elevator.buildingId);
      if (!target) return;
      const s = await this.settings.get(tenantId);
      await this.sms.send(target.phone, fieldSms('FAULT_ON_THE_WAY', s.defaultLocale, { company: s.companyName, building: target.building, number: f.number }));
    } catch (e) {
      this.logger.error(`"Ekip yolda" SMS'i gönderilemedi: ${(e as Error).message}`);
    }
  }
}

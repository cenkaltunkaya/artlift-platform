import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { PrismaService } from '../db/prisma.service.js';
import { AppError } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from '../messaging/message.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { activeDevices, canReceiveApp } from '../messaging/app-push.js';
import { MOBILE_PUSH_PROVIDER, type MobilePushProvider } from '../messaging/mobile-push.js';
import type { Tx } from '../db/prisma.service.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { balancesOf, money, ZERO } from './ledger.js';

export type ReminderSkip = 'NO_BALANCE' | 'SMS_DISABLED' | 'NO_PHONE' | 'NOT_ACTIVE' | 'EMAIL_DISABLED' | 'NO_EMAIL' | 'NO_APP';
export type ReminderChannel = 'SMS' | 'EMAIL' | 'APP';

/**
 * 22.12.2026 (Cenk): hatırlatmanın uygulama bildirimi alıcıları — carinin **ödeme yapan** portal kullanıcıları
 * (rolünde `portal.pay` olan, cariye ya da carinin herhangi bir etkin binasına atanmış; portal ekstre kuralıyla aynı, 23.12.2026) içinden
 * uygulamaya giriş yapmış (oturumu açık cihaz kaydı olan) kişiler. Sakin ve görevli borç hatırlatması almaz (ödeme
 * yöneticinin işidir). `pushOn`: telefon bildirimi izni ve anahtarı da olanlar (diğerleri hatırlatmayı uygulamanın
 * Bildirimler bölümünde görür).
 */
export async function reminderAppRecipients(tx: Tx, customerId: string): Promise<{ userIds: string[]; pushOn: number }> {
  const buildings = await tx.building.findMany({ where: { customerId, archivedAt: null }, select: { id: true } });
  const or = [{ scopeType: 'CUSTOMER' as const, scopeId: customerId }, ...(buildings.length ? [{ scopeType: 'BUILDING' as const, scopeId: { in: buildings.map((b) => b.id) } }] : [])];
  const users = await tx.user.findMany({
    where: {
      status: 'ACTIVE',
      archivedAt: null,
      roleAssignments: { some: { role: { side: 'CUSTOMER', archivedAt: null, OR: [{ systemKey: null }, { systemKey: { not: 'resident' } }], permissions: { some: { permission: 'portal.pay' } } }, OR: or } },
    },
    select: { id: true },
  });
  const devices = await activeDevices(tx, users.map((u) => u.id));
  const withApp = [...new Set(devices.map((d) => d.userId))];
  const pushOn = new Set(devices.filter(canReceiveApp).map((d) => d.userId)).size;
  return { userIds: withApp, pushOn };
}

/**
 * Elle ödeme hatırlatması (Aşama 10): ofis bakiye listesinden carileri seçer; bakiye + portal bağlantılı SMS gider
 * (carinin SMS ayarı açıksa). Aynı cariye ayardaki gün (7) içinde ikinci hatırlatma, onay (`confirm`) olmadan gönderilmez.
 * Otomatik borç SMS'i yoktur.
 */
@Injectable()
export class ReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notify: ManagerNotifyService,
    private readonly messages: MessageService,
    @Inject(MOBILE_PUSH_PROVIDER) private readonly mobilePush: MobilePushProvider,
  ) {}

  /**
   * Hatırlatma penceresi: seçili carilerde uygulama bildirimi alabilecek kişi ve cari sayısı. Hiç yoksa "Uygulama
   * bildirimi" seçeneği pasif gösterilir. `providerConfigured` false ise (canlıda telefon bildirim hesabı henüz yok)
   * hatırlatma yine uygulamanın Bildirimler bölümüne düşer, telefona bildirim gelmez.
   */
  preview(auth: AuthContext, customerIds: string[]) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      let appUsers = 0;
      let appCustomers = 0;
      let pushOn = 0;
      const customers = await tx.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true } });
      for (const c of customers) {
        const r = await reminderAppRecipients(tx, c.id);
        appUsers += r.userIds.length;
        pushOn += r.pushOn;
        if (r.userIds.length) appCustomers++;
      }
      return { customers: customers.length, app: { users: appUsers, customers: appCustomers, pushOn, providerConfigured: this.mobilePush.configured } };
    });
  }

  async send(auth: AuthContext, customerIds: string[], confirm: boolean, ip: string, channels: ReminderChannel[] = ['SMS']) {
    const acc = await this.settings.accountSettings(auth.tenantId);
    const s = await this.settings.get(auth.tenantId);
    const origin = await this.notify.origin(auth.tenantId);
    const since = new Date(Date.now() - acc.reminderIntervalDays * 86_400_000);
    const plan = await this.prisma.tx(auth.tenantId, async (tx) => {
      const customers = await tx.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, name: true, phone: true, email: true, smsEnabled: true, emailEnabled: true, status: true, archivedAt: true, buildings: { where: { archivedAt: null }, select: { managerPhone: true, managerEmail: true }, take: 2 } },
      });
      const bal = await balancesOf(tx, customers.map((c) => c.id));
      const recent = await tx.accountReminder.groupBy({ by: ['customerId'], where: { kind: 'SMS_REMINDER', customerId: { in: customerIds }, createdAt: { gte: since } }, _max: { createdAt: true } });
      return { customers, bal, recent: new Map(recent.map((r) => [r.customerId!, r._max.createdAt!])) };
    });
    const recentList = plan.customers.filter((c) => plan.recent.has(c.id)).map((c) => ({ id: c.id, name: c.name, sentAt: plan.recent.get(c.id)! }));
    if (recentList.length && !confirm) {
      throw new AppError(HttpStatus.CONFLICT, 'REMINDER_RECENTLY_SENT', { meta: { days: acc.reminderIntervalDays, customers: recentList } });
    }
    const sent: { id: string; name: string; amount: string }[] = [];
    const skipped: { id: string; name: string; reason: ReminderSkip }[] = [];
    const wantSms = channels.includes('SMS');
    const wantEmail = channels.includes('EMAIL');
    const wantApp = channels.includes('APP');
    for (const c of plan.customers) {
      const app = wantApp ? await this.prisma.tx(auth.tenantId, (tx) => reminderAppRecipients(tx, c.id)) : { userIds: [], pushOn: 0 };
      const balance = plan.bal.get(c.id) ?? ZERO;
      const single = c.buildings.length === 1 ? c.buildings[0]! : null;
      const phone = c.phone ?? single?.managerPhone ?? null;
      const email = c.email ?? single?.managerEmail ?? null;
      const smsOk = wantSms && c.smsEnabled && !!phone;
      const emailOk = wantEmail && c.emailEnabled && !!email;
      // Uygulama bildirimi carinin SMS/e-posta ayarından bağımsızdır (müşteri bildirimleri ücretsiz; Aşama 14 B.5).
      const appOk = wantApp && app.userIds.length > 0;
      const reason: ReminderSkip | null =
        c.status !== 'ACTIVE' || c.archivedAt
          ? 'NOT_ACTIVE'
          : balance.lte(0)
            ? 'NO_BALANCE'
            : smsOk || emailOk || appOk
              ? null
              : wantSms && !c.smsEnabled
                ? 'SMS_DISABLED'
                : wantSms
                  ? 'NO_PHONE'
                  : wantEmail && !c.emailEnabled
                    ? 'EMAIL_DISABLED'
                    : wantEmail
                      ? 'NO_EMAIL'
                      : 'NO_APP';
      if (reason) {
        skipped.push({ id: c.id, name: c.name, reason });
        continue;
      }
      // Hatırlatma kaydı ve mesaj(lar) aynı işlemde; gönderimi giden kutusu işçisi yapar.
      await this.prisma.tx(auth.tenantId, async (tx) => {
        const refId = uuidv7();
        await tx.accountReminder.create({ data: { tenantId: auth.tenantId, kind: 'SMS_REMINDER', refId, customerId: c.id, createdById: auth.userId } });
        const params = { customer: c.name, amount: formatMoney(balance.toFixed(2), s.defaultLocale, 'TRY'), link: `${origin}/portal/account` };
        const common = { kind: 'PAYMENT_REMINDER' as const, params, ref: { type: 'customer', id: c.id }, dedupe: `PAYMENT_REMINDER:${refId}`, createdById: auth.userId };
        if (wantSms) await this.messages.enqueue(tx, auth.tenantId, { ...common, channels: ['SMS'], target: phone ? { type: 'PHONE', phone, customerId: c.id } : { type: 'CUSTOMER', customerId: c.id } });
        if (wantEmail) await this.messages.enqueue(tx, auth.tenantId, { ...common, channels: ['EMAIL'], target: email ? { type: 'EMAIL', email, customerId: c.id } : { type: 'CUSTOMER', customerId: c.id } });
        // Bildirim adsız ve tutarsızdır (kilit ekranında borç görünmez); dokununca portal ekstresi (Hesabım) açılır.
        if (appOk) await notifyUsers(tx, auth.tenantId, app.userIds, 'portal.payment_reminder', { url: '/portal/account', customerId: c.id, reminderId: refId });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.reminder_sms', entityType: 'customer', entityId: c.id, after: { balance: money(balance), phone: smsOk ? phone : null, email: emailOk ? email : null, appUsers: appOk ? app.userIds.length : 0, channels }, ip });
      });
      sent.push({ id: c.id, name: c.name, amount: money(balance)! });
    }
    return { sent, skipped, repeated: recentList.map((r) => r.id) };
  }
}

import { HttpStatus, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { PrismaService } from '../db/prisma.service.js';
import { AppError } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from '../messaging/message.service.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { balancesOf, money, ZERO } from './ledger.js';

export type ReminderSkip = 'NO_BALANCE' | 'SMS_DISABLED' | 'NO_PHONE' | 'NOT_ACTIVE' | 'EMAIL_DISABLED' | 'NO_EMAIL';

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
  ) {}

  async send(auth: AuthContext, customerIds: string[], confirm: boolean, ip: string, channels: ('SMS' | 'EMAIL')[] = ['SMS']) {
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
    for (const c of plan.customers) {
      const balance = plan.bal.get(c.id) ?? ZERO;
      const single = c.buildings.length === 1 ? c.buildings[0]! : null;
      const phone = c.phone ?? single?.managerPhone ?? null;
      const email = c.email ?? single?.managerEmail ?? null;
      const smsOk = wantSms && c.smsEnabled && !!phone;
      const emailOk = wantEmail && c.emailEnabled && !!email;
      const reason: ReminderSkip | null =
        c.status !== 'ACTIVE' || c.archivedAt
          ? 'NOT_ACTIVE'
          : balance.lte(0)
            ? 'NO_BALANCE'
            : smsOk || emailOk
              ? null
              : wantSms && !c.smsEnabled
                ? 'SMS_DISABLED'
                : wantSms
                  ? 'NO_PHONE'
                  : !c.emailEnabled
                    ? 'EMAIL_DISABLED'
                    : 'NO_EMAIL';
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
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.reminder_sms', entityType: 'customer', entityId: c.id, after: { balance: money(balance), phone: smsOk ? phone : null, email: emailOk ? email : null, channels }, ip });
      });
      sent.push({ id: c.id, name: c.name, amount: money(balance)! });
    }
    return { sent, skipped, repeated: recentList.map((r) => r.id) };
  }
}

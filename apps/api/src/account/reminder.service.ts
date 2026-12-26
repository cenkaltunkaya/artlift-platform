import { managingCompanyOf } from '../registry/managed-scope.js';
import { HttpStatus, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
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
import { addDaysIso, balancesOf, money, todayIso, ZERO } from './ledger.js';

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
  // Yönetim şirketi (ADR-0013): binanın borç hatırlatması, binayı yöneten şirketin yöneticilerine de gider.
  const company = await managingCompanyOf(tx, customerId);
  const or = [{ scopeType: 'CUSTOMER' as const, scopeId: customerId }, ...(company ? [{ scopeType: 'CUSTOMER' as const, scopeId: company }] : []), ...(buildings.length ? [{ scopeType: 'BUILDING' as const, scopeId: { in: buildings.map((b) => b.id) } }] : [])];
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
export class ReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReminderService.name);
  private timer: NodeJS.Timeout | null = null;

  /** Kendiliğinden hatırlatma saatte bir denenir (ayar kapalıysa hiçbir şey yapmaz; testte kapalı, elle çağrılır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    this.timer = setInterval(() => void this.autoScan().catch((e) => this.logger.error(e)), 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Denetim 24.12.2026 (urun-05): vadesi geçen borca kendiliğinden hatırlatma. Yalnız ayarı AÇIK firmalarda, Türkiye
   * saatiyle 10:00–18:00 arasında ve günde bir kez çalışır. Cari başına ayda en çok `maxPerMonth` ve son hatırlatmadan
   * `reminderIntervalDays` gün geçmişse. Elle hatırlatmayla aynı yol (aynı mesaj, aynı kayıt, işlem geçmişinde auto: true).
   */
  async autoScan(now = new Date()) {
    const result = { tenants: 0, sent: 0, skipped: 0 };
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (hour < 10 || hour >= 18) return result;
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      try {
        const acc = await this.settings.accountSettings(t.id);
        if (!acc.autoReminder.enabled) continue;
        const today = todayIso();
        const refDate = new Date(`${today}T00:00:00Z`);
        const ids = await this.prisma.tx(t.id, async (tx) => {
          if (await tx.accountReminder.count({ where: { kind: 'AUTO_REMINDER_RUN', refDate } })) return null;
          await tx.accountReminder.create({ data: { tenantId: t.id, kind: 'AUTO_REMINDER_RUN', refDate } });
          const limit = addDaysIso(today, -acc.autoReminder.overdueDays);
          const overdue = await tx.$queryRaw<{ customer_id: string }[]>`
            SELECT DISTINCT e.customer_id
            FROM account_entry e
            JOIN customer c ON c.id = e.customer_id AND c.status = 'ACTIVE' AND c.archived_at IS NULL
            WHERE e.direction = 'DEBIT' AND e.due_date < ${limit}::date
              AND e.total_amount - COALESCE((SELECT SUM(a.amount) FROM account_allocation a WHERE a.released_at IS NULL AND a.debit_entry_id = e.id), 0) > 0
            LIMIT 2000`;
          const cand = overdue.map((r) => r.customer_id);
          if (!cand.length) return [];
          const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+03:00`);
          const recentSince = new Date(now.getTime() - acc.reminderIntervalDays * 86_400_000);
          const sent = await tx.accountReminder.findMany({ where: { kind: 'SMS_REMINDER', customerId: { in: cand }, createdAt: { gte: monthStart < recentSince ? monthStart : recentSince } }, select: { customerId: true, createdAt: true } });
          const block = new Set<string>();
          const perMonth = new Map<string, number>();
          for (const r of sent) {
            if (!r.customerId) continue;
            if (r.createdAt >= recentSince) block.add(r.customerId);
            if (r.createdAt >= monthStart) perMonth.set(r.customerId, (perMonth.get(r.customerId) ?? 0) + 1);
          }
          return cand.filter((id) => !block.has(id) && (perMonth.get(id) ?? 0) < acc.autoReminder.maxPerMonth);
        });
        if (ids === null) continue;
        result.tenants++;
        if (!ids.length) continue;
        const r = await this.send({ tenantId: t.id, userId: null }, ids, false, '', ['SMS', 'APP'], { auto: true });
        result.sent += r.sent.length;
        result.skipped += r.skipped.length;
      } catch (e) {
        this.logger.error(`Kendiliğinden ödeme hatırlatması hata verdi (${t.id}): ${(e as Error).message}`);
      }
    }
    return result;
  }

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

  async send(auth: Pick<AuthContext, 'tenantId'> & { userId: string | null }, customerIds: string[], confirm: boolean, ip: string, channels: ReminderChannel[] = ['SMS'], opts: { auto?: boolean } = {}) {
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
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.reminder_sms', entityType: 'customer', entityId: c.id, after: { balance: money(balance), phone: smsOk ? phone : null, email: emailOk ? email : null, appUsers: appOk ? app.userIds.length : 0, channels, ...(opts.auto ? { auto: true } : {}) }, ip });
      });
      sent.push({ id: c.id, name: c.name, amount: money(balance)! });
    }
    return { sent, skipped, repeated: recentList.map((r) => r.id) };
  }
}

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import type { OnlinePaymentSettings } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { ENV, type Env } from '../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { newPublicToken } from '../field/uploads.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AccountService } from './account.service.js';
import { PaymentService } from './payment.service.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from './payment-provider.js';
import { balanceOf, D, lockCustomer, money, SEQ, todayIso } from './ledger.js';

/**
 * Online ödeme (Aşama 10): portal → sağlayıcının ödeme sayfası → geri dönüş → sunucudan sağlayıcıya doğrulama sorgusu →
 * tek tahsilat. Aynı geri dönüş ikinci kez gelse de `status = PENDING` koşullu güncelleme yalnızca bir kez başarır.
 */
@Injectable()
export class OnlinePaymentService {
  private readonly logger = new Logger('OnlineÖdeme');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notify: ManagerNotifyService,
    private readonly account: AccountService,
    private readonly payments: PaymentService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ---------- Ayarlar (payment.settings) ----------

  /** Ayar ekranı: açık/kapalı, mod ve anahtarların tanımlı olup olmadığı (yalnızca son 4 hane). Anahtar hiç dönmez. */
  async settingsView(tenantId: string) {
    const s = await this.settings.onlinePaymentSettings(tenantId);
    return {
      enabled: s.enabled,
      mode: s.mode,
      provider: this.gateway.provider,
      sandbox: this.gateway.keyInfo('SANDBOX'),
      live: this.gateway.keyInfo('LIVE'),
    };
  }

  async updateSettings(auth: AuthContext, input: OnlinePaymentSettings, ip: string) {
    if (input.enabled && !this.gateway.keyInfo(input.mode).configured) throw Errors.conflict('ONLINE_PAYMENT_NOT_CONFIGURED');
    const before = await this.settings.onlinePaymentSettings(auth.tenantId);
    await this.settings.writeOnlinePaymentSettings(auth.tenantId, input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'payment.online_settings', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.settingsView(auth.tenantId);
  }

  /** Portalın "Öde" düğmesi görünür mü (anahtarlar tanımlı ve ayar açık). */
  async enabled(tenantId: string) {
    const s = await this.settings.onlinePaymentSettings(tenantId);
    return s.enabled && Boolean(this.gateway.get(s.mode));
  }

  private callbackBase(origin: string) {
    return (this.env.PUBLIC_API_ORIGIN || origin).replace(/\/$/, '');
  }

  // ---------- Ödeme başlatma (portal.pay; kapsam çağıranda denetlenir) ----------

  async start(auth: AuthContext, customerId: string, amount: string | undefined, ip: string) {
    const s = await this.settings.onlinePaymentSettings(auth.tenantId);
    const provider = s.enabled ? this.gateway.get(s.mode) : null;
    if (!provider) throw Errors.conflict('ONLINE_PAYMENT_DISABLED');
    const tenant = await this.settings.get(auth.tenantId);
    const prep = await this.prisma.tx(auth.tenantId, async (tx) => {
      const balance = await balanceOf(tx, customerId);
      if (balance.lte(0)) throw Errors.conflict('NOTHING_TO_PAY');
      const amt = amount ? D(amount) : balance;
      if (amt.gt(balance)) throw new AppError(HttpStatus.CONFLICT, 'AMOUNT_EXCEEDS_BALANCE', { meta: { balance: money(balance) } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true, phone: true, email: true } });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { name: true, city: true, address: true } });
      const row = await tx.onlinePayment.create({
        data: {
          id: uuidv7(),
          tenantId: auth.tenantId,
          customerId,
          userId: auth.userId,
          amount: amt,
          provider: provider.name,
          mode: s.mode,
          conversationId: uuidv7(),
          callbackKey: randomBytes(24).toString('base64url'),
        },
      });
      return { row, user, c };
    });
    const origin = await this.notify.origin(auth.tenantId);
    let session;
    try {
      session = await provider.initialize({
        conversationId: prep.row.conversationId,
        amount: prep.row.amount.toFixed(2),
        currency: 'TRY',
        basketId: prep.row.id,
        callbackUrl: `${this.callbackBase(origin)}/api/v1/public/payments/callback/${prep.row.callbackKey}`,
        locale: tenant.defaultLocale,
        buyer: {
          id: auth.userId,
          name: prep.user.firstName || '-',
          surname: prep.user.lastName || '-',
          phone: prep.user.phone ?? '',
          email: prep.user.email ?? 'noreply@artlift.local',
          ip: ip || '127.0.0.1',
          city: prep.c.city || 'Istanbul',
          address: prep.c.address || '-',
        },
        itemName: `${tenant.companyName} – ${prep.c.name}`.slice(0, 120),
      });
    } catch (e) {
      this.logger.error(`Ödeme başlatılamadı: ${(e as Error).message}`);
      await this.prisma.tx(auth.tenantId, (tx) => tx.onlinePayment.update({ where: { id: prep.row.id }, data: { status: 'FAILED', errorCode: 'INIT_FAILED', completedAt: new Date() } }));
      throw Errors.conflict('ONLINE_PAYMENT_PROVIDER_ERROR');
    }
    await this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.onlinePayment.update({ where: { id: prep.row.id }, data: { providerToken: session.token } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'payment.online_start',
        entityType: 'online_payment',
        entityId: prep.row.id,
        after: { customerId, amount: prep.row.amount.toFixed(2), mode: s.mode, provider: provider.name },
        ip,
      });
    });
    return { id: prep.row.id, amount: prep.row.amount.toFixed(2), mode: s.mode, paymentPageUrl: session.paymentPageUrl, checkoutFormContent: session.checkoutFormContent };
  }

  /** Portal: kendi başlattığı girişimin durumu (başkasınınki 404). */
  async status(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.onlinePayment.findUnique({ where: { id } });
      if (!r || r.userId !== auth.userId) throw Errors.notFound();
      const p = r.paymentId ? await tx.payment.findUnique({ where: { id: r.paymentId }, select: { id: true, number: true } }) : null;
      return { id: r.id, status: r.status, amount: r.amount.toFixed(2), customerId: r.customerId, payment: p, createdAt: r.createdAt, completedAt: r.completedAt };
    });
  }

  // ---------- Geri dönüş (oturumsuz) ----------

  /**
   * Sağlayıcının geri dönüşü. Gövdedeki hiçbir değere güvenilmez: girişim adresteki anahtarla bulunur, sonuç sunucudan
   * sağlayıcıya sorulur; konuşma kimliği, belirteç ve tutar eşleşmezse tahsilat yazılmaz. Dönen değer: portal yönlendirmesi.
   */
  async callback(tenantId: string, key: string, bodyToken: string | undefined): Promise<{ redirect: string; outcome: 'SUCCEEDED' | 'FAILED' | 'NOT_FOUND' | 'ALREADY' }> {
    const origin = await this.notify.origin(tenantId);
    const portal = (result: string, id?: string) => `${origin}/portal/account?payment=${result}${id ? `&id=${id}` : ''}`;
    const row = await this.prisma.tx(tenantId, (tx) => tx.onlinePayment.findUnique({ where: { callbackKey: key } }));
    if (!row) return { redirect: portal('failed'), outcome: 'NOT_FOUND' };
    if (row.status !== 'PENDING') return { redirect: portal(row.status === 'SUCCEEDED' ? 'success' : 'failed', row.id), outcome: 'ALREADY' };
    if (bodyToken && row.providerToken && bodyToken !== row.providerToken) {
      this.logger.warn(`Geri dönüş belirteci uyuşmuyor (${row.id})`);
    }
    const provider = this.gateway.get(row.mode as 'SANDBOX' | 'LIVE');
    const tenant = await this.settings.get(tenantId);
    if (!provider || !row.providerToken) return { redirect: portal('failed', row.id), outcome: 'FAILED' };
    let result;
    try {
      result = await provider.retrieve(row.providerToken, row.conversationId, tenant.defaultLocale);
    } catch (e) {
      // Sorgu yapılamadı: girişim beklemede kalır; aynı geri dönüş/yeniden deneme sonra tamamlar.
      this.logger.error(`Ödeme sonucu sorgulanamadı (${row.id}): ${(e as Error).message}`);
      return { redirect: portal('pending', row.id), outcome: 'FAILED' };
    }
    const amountOk = result.paidPrice !== null && D(result.paidPrice).eq(row.amount);
    const ok = result.success && result.conversationId === row.conversationId && (!result.token || result.token === row.providerToken) && amountOk;
    const raw = result.summary as Prisma.InputJsonValue;
    if (!ok) {
      await this.prisma.tx(tenantId, async (tx) => {
        const n = await tx.onlinePayment.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'FAILED', errorCode: result.errorCode ?? (amountOk ? 'MISMATCH' : 'AMOUNT_MISMATCH'), rawResult: raw, completedAt: new Date() } });
        if (n.count) await this.audit.log(tx, { tenantId, action: 'payment.online_failed', entityType: 'online_payment', entityId: row.id, after: { errorCode: result.errorCode, amountOk } });
      });
      return { redirect: portal('failed', row.id), outcome: 'FAILED' };
    }
    const locale = tenant.defaultLocale;
    const created = await this.account.run(tenantId, async (tx) => {
      // Koşullu geçiş: eşzamanlı iki geri dönüşten yalnızca biri tahsilat yazar.
      const n = await tx.onlinePayment.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'SUCCEEDED', rawResult: raw, completedAt: new Date() } });
      if (!n.count) return null;
      const acc = await tx.cashAccount.findFirst({ where: { type: 'ONLINE', archivedAt: null } });
      if (!acc) throw Errors.conflict('CENTRAL_CASH_MISSING');
      await lockCustomer(tx, row.customerId);
      const id = uuidv7();
      const number = await nextDocumentNumber(tx, tenantId, SEQ.receipt[0], SEQ.receipt[1]);
      const payer = await tx.user.findUnique({ where: { id: row.userId }, select: { firstName: true, lastName: true } });
      const p = await tx.payment.create({
        data: {
          id,
          tenantId,
          number,
          customerId: row.customerId,
          paidOn: new Date(`${todayIso()}T00:00:00Z`),
          amount: row.amount,
          method: 'ONLINE',
          cashAccountId: acc.id,
          payerName: payer ? `${payer.firstName} ${payer.lastName}`.trim() : '',
          collectedById: null,
          source: 'PORTAL',
          publicToken: newPublicToken(),
          onlinePaymentId: row.id,
          note: result.providerPaymentId ? `iyzico ${result.providerPaymentId}` : '',
        },
      });
      await tx.onlinePayment.update({ where: { id: row.id }, data: { paymentId: id } });
      await this.payments.writeLedger(tx, { tenantId, userId: null, locale }, p, acc.id);
      await this.audit.log(tx, {
        tenantId,
        userId: row.userId,
        action: 'payment.online_succeeded',
        entityType: 'payment',
        entityId: id,
        after: { number, customerId: row.customerId, amount: row.amount.toFixed(2), onlinePaymentId: row.id, mode: row.mode },
      });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: row.customerId }, select: { name: true } });
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'payment.manage'), 'payment.online_received', {
        paymentId: id,
        number,
        customer: c.name,
        amount: row.amount.toFixed(2),
      });
      return { id };
    });
    if (!created) return { redirect: portal('success', row.id), outcome: 'ALREADY' };
    await this.payments.sendReceiptSms(tenantId, created.id);
    return { redirect: portal('success', row.id), outcome: 'SUCCEEDED' };
  }
}

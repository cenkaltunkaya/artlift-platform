import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { onlinePaymentSettingsSchema, type OnlinePaymentSettings } from '@artlift/shared';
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
import type { OnlinePayment, Prisma } from '../generated/prisma/client.js';
import { AccountService } from './account.service.js';
import { PaymentService } from './payment.service.js';
import { PAYMENT_GATEWAY, type CheckoutResult, type PaymentGateway, type PaymentQueryResult } from './payment-provider.js';
import { registerJob, trackJob } from '../common/job-heartbeat.js';
import { balanceOf, D, lockCustomer, money, SEQ, todayIso } from './ledger.js';

/** Bekleyen ödemeler bu aralıkla sağlayıcıya sorulur. */
export const ONLINE_PAYMENT_POLL_MS = 5 * 60_000;
/** Yeni başlatılan girişim bu süre dolmadan sorulmaz (müşteri formda; geri dönüş zaten gelecek). */
export const ONLINE_PAYMENT_POLL_MIN_AGE_MS = 2 * 60_000;
/**
 * Ödeme formunun süresi (iyzico'da belirteç 30 dk geçerli; 3D doğrulaması için pay bırakılır). Bu süreden sonra hâlâ
 * ödenmemiş girişim "süresi doldu" olarak kapanır; önce kapatılmaz (müşteri formda olabilir, kartı reddedilip yeniden deneyebilir).
 */
export const ONLINE_PAYMENT_EXPIRE_MS = 60 * 60_000;
/** Ödeme formu açılırken (belirteç henüz yazılmadan) girişimin "sonuçlanmamış" sayıldığı süre. */
export const ONLINE_PAYMENT_INIT_GRACE_MS = 2 * 60_000;
/** Bir turda firma başına en çok bu kadar girişim sorulur (en eskiden başlanır; kalan sonraki tura). */
const POLL_BATCH = 100;

export interface ReconcileResult {
  checked: number;
  succeeded: number;
  failed: number;
  expired: number;
  /** Sağlayıcıya ulaşılamadı / sorgulanamadı: beklemede kaldı, sonraki turda yeniden denenecek */
  errors: number;
}

/**
 * Online ödeme (Aşama 10): portal → sağlayıcının ödeme sayfası → geri dönüş → sunucudan sağlayıcıya doğrulama sorgusu →
 * tek tahsilat. Aynı geri dönüş ikinci kez gelse de `status = PENDING` koşullu güncelleme yalnızca bir kez başarır.
 * Geri dönüş hiç gelmezse (müşteri sayfayı kapattı) arka plan işi bekleyen girişimi sağlayıcıya sorar (`reconcilePending`).
 */
@Injectable()
export class OnlinePaymentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OnlineÖdeme');
  private timer?: NodeJS.Timeout;
  private reconciling = false;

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

  /** Bekleyen ödeme sorgusu 5 dakikada bir (testte kapalı, elle çağrılır). */
  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('online_payments', ONLINE_PAYMENT_POLL_MS, 70_000);
    const run = () => void trackJob('online_payments', () => this.reconcilePending()).catch((e) => this.logger.error(e));
    setTimeout(run, 70_000).unref();
    this.timer = setInterval(run, ONLINE_PAYMENT_POLL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Ayarlar (payment.settings) ----------

  /** Ayar ekranı: açık/kapalı, mod ve anahtarların tanımlı olup olmadığı (yalnızca son 4 hane). Anahtar hiç dönmez. */
  async settingsView(tenantId: string) {
    const s = await this.settings.onlinePaymentSettings(tenantId);
    return {
      // Anahtar yoksa (ör. canlıda iyzico bağlanmamış) kayıtlı ayar açık olsa da kapalı görünür (backend-para-01).
      enabled: s.enabled && this.gateway.keyInfo(s.mode).configured,
      mode: s.mode,
      provider: this.gateway.provider,
      sandbox: this.gateway.keyInfo('SANDBOX'),
      live: this.gateway.keyInfo('LIVE'),
    };
  }

  /** Gelen gövdeyi kayıtlı ayarla birleştirip doğrular (gönderilmeyen alan korunur; backend-para-16). */
  mergedSettings(tenantId: string, raw: unknown): Promise<OnlinePaymentSettings> {
    return this.settings.merged(tenantId, 'onlinePayment', onlinePaymentSettingsSchema, raw);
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
    // Aynı cari için sonuçlanmamış girişim varsa önce sağlayıcıya sorulur: ödenmişse tahsilat yazılır (bakiye düşer),
    // süresi dolmuşsa kapanır. Böylece "ödedim, geri dönmeden yeniden Öde'ye bastım" ikinci kez ödetmez (backend-para-19).
    await this.reconcileCustomer(auth.tenantId, customerId, tenant.defaultLocale);
    const prep = await this.prisma.tx(auth.tenantId, async (tx) => {
      // Cari kilidi: aynı anda gelen iki "Öde" sıraya girer; ikincisi birincinin girişimini görür.
      await lockCustomer(tx, customerId);
      const balance = await balanceOf(tx, customerId);
      if (balance.lte(0)) throw Errors.conflict('NOTHING_TO_PAY');
      const amt = amount ? D(amount) : balance;
      if (amt.gt(balance)) throw new AppError(HttpStatus.CONFLICT, 'AMOUNT_EXCEEDS_BALANCE', { meta: { balance: money(balance) } });
      // Sonuçlanmamış girişimlerin tutarı sınırdan düşülür (müşteri iki sekmede borcundan fazlasını ödemesin).
      // Ödeme formu hiç açılamamış eski girişim (belirteç yok) sayılmaz: para çekilmiş olamaz.
      const open = await tx.onlinePayment.aggregate({
        where: { customerId, status: 'PENDING', OR: [{ providerToken: { not: null } }, { createdAt: { gt: new Date(Date.now() - ONLINE_PAYMENT_INIT_GRACE_MS) } }] },
        _sum: { amount: true },
      });
      const pending = open._sum.amount ?? D(0);
      if (pending.gt(0) && amt.gt(balance.minus(pending))) {
        const available = balance.minus(pending);
        throw new AppError(HttpStatus.CONFLICT, 'ONLINE_PAYMENT_IN_PROGRESS', { meta: { pending: money(pending), available: money(available.lt(0) ? D(0) : available) } });
      }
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
    // Girişimi başlatan sağlayıcı artık geçerli değilse (ör. sahte sağlayıcıyla açılmış eski girişim) sonuç kabul edilmez.
    if (!provider || !row.providerToken || provider.name !== row.provider) return { redirect: portal('failed', row.id), outcome: 'FAILED' };
    let result;
    try {
      result = await provider.retrieve(row.providerToken, row.conversationId, tenant.defaultLocale);
    } catch (e) {
      // Sorgu yapılamadı: girişim beklemede kalır; aynı geri dönüş/yeniden deneme sonra tamamlar.
      this.logger.error(`Ödeme sonucu sorgulanamadı (${row.id}): ${(e as Error).message}`);
      return { redirect: portal('pending', row.id), outcome: 'FAILED' };
    }
    const outcome = await this.settle(tenantId, row, result, tenant.defaultLocale, 'callback');
    return { redirect: portal(outcome === 'FAILED' ? 'failed' : 'success', row.id), outcome };
  }

  /**
   * Sağlayıcı sonucunu girişime işler (geri dönüş ve arka plan sorgusu aynı yolu kullanır). Başarı ancak konuşma kimliği,
   * belirteç ve tutar tutuyorsa kabul edilir; tahsilat `status = PENDING` koşullu geçişiyle TEK kez yazılır
   * (eşzamanlı geri dönüş + sorgu ya da iki sunucu aynı anda çalışsa da ikincisi ALREADY döner).
   */
  private async settle(tenantId: string, row: OnlinePayment, result: CheckoutResult, locale: string, via: 'callback' | 'poll'): Promise<'SUCCEEDED' | 'FAILED' | 'ALREADY'> {
    const amountOk = result.paidPrice !== null && D(result.paidPrice).eq(row.amount);
    const ok = result.success && result.conversationId === row.conversationId && (!result.token || result.token === row.providerToken) && amountOk;
    const raw = result.summary as Prisma.InputJsonValue;
    if (!ok) {
      if (result.success) this.logger.error(`Sağlayıcı "ödendi" dedi ama kayıtla tutmuyor (${row.id}): tutar ${amountOk ? 'tutuyor' : 'TUTMUYOR'}; elle inceleyin`);
      await this.prisma.tx(tenantId, async (tx) => {
        const n = await tx.onlinePayment.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'FAILED', errorCode: result.errorCode ?? (amountOk ? 'MISMATCH' : 'AMOUNT_MISMATCH'), rawResult: raw, completedAt: new Date() } });
        if (n.count) await this.audit.log(tx, { tenantId, action: 'payment.online_failed', entityType: 'online_payment', entityId: row.id, after: { errorCode: result.errorCode, amountOk, via } });
      });
      return 'FAILED';
    }
    const created = await this.account.run(tenantId, async (tx) => {
      // Koşullu geçiş: eşzamanlı iki geri dönüşten (ya da geri dönüş + arka plan sorgusundan) yalnızca biri tahsilat yazar.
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
        after: { number, customerId: row.customerId, amount: row.amount.toFixed(2), onlinePaymentId: row.id, mode: row.mode, via },
      });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: row.customerId }, select: { name: true } });
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'payment.manage'), 'payment.online_received', {
        paymentId: id,
        number,
        customer: c.name,
        amount: row.amount.toFixed(2),
      });
      await this.payments.queueReceipt(tx, tenantId, id);
      return { id };
    });
    return created ? 'SUCCEEDED' : 'ALREADY';
  }

  // ---------- Geri dönüşü gelmeyen ödemeler (arka plan işi) ----------

  /**
   * Bekleyen girişimleri sağlayıcıya sorar (denetim 24.12.2026, backend-para-02): müşteri ödeyip sayfayı kapattıysa
   * geri dönüş gelmez, para çekilmiş olur ama tahsilat yazılmazdı. Başarılıysa tahsilat `settle` ile tek kez yazılır;
   * form süresi dolmadan "ödenmedi/red" yanıtı girişimi kapatmaz; süre dolunca son sorgudan sonra kapanır.
   * Sağlayıcıya ulaşılamazsa girişim beklemede kalır. Tekrar çalıştırmak güvenlidir.
   */
  async reconcilePending(now = new Date()): Promise<ReconcileResult> {
    const result: ReconcileResult = { checked: 0, succeeded: 0, failed: 0, expired: 0, errors: 0 };
    // Önceki tur bitmediyse (sağlayıcı yavaş) üst üste binmez.
    if (this.reconciling) return result;
    this.reconciling = true;
    try {
      const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
      for (const t of tenants) {
        try {
          await this.reconcileTenant(t.id, now, result);
        } catch (e) {
          result.errors++;
          this.logger.error(`Bekleyen ödemeler taranamadı (${t.id}): ${(e as Error).message}`);
        }
      }
    } finally {
      this.reconciling = false;
    }
    if (result.succeeded || result.failed || result.expired || result.errors) {
      this.logger.log(`Bekleyen ödeme sorgusu: ${result.checked} soruldu, ${result.succeeded} tahsilat yazıldı, ${result.failed} başarısız, ${result.expired} süresi doldu, ${result.errors} sorgulanamadı`);
    }
    return result;
  }

  /** Tek carinin bekleyen girişimlerini sağlayıcıya sorar (yeni ödeme başlatılmadan önce). Hata yeni ödemeyi durdurmaz; girişim beklemede kalır. */
  private async reconcileCustomer(tenantId: string, customerId: string, locale: string) {
    const rows = await this.prisma.tx(tenantId, (tx) => tx.onlinePayment.findMany({ where: { customerId, status: 'PENDING', providerToken: { not: null } }, orderBy: { createdAt: 'asc' }, take: 10 }));
    const result: ReconcileResult = { checked: 0, succeeded: 0, failed: 0, expired: 0, errors: 0 };
    for (const row of rows) {
      try {
        await this.reconcileOne(tenantId, row, locale, new Date(), result);
      } catch (e) {
        this.logger.error(`Bekleyen ödeme işlenemedi (${row.id}): ${(e as Error).message}`);
      }
    }
  }

  private async reconcileTenant(tenantId: string, now: Date, result: ReconcileResult) {
    const rows = await this.prisma.tx(tenantId, (tx) =>
      tx.onlinePayment.findMany({ where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - ONLINE_PAYMENT_POLL_MIN_AGE_MS) } }, orderBy: { createdAt: 'asc' }, take: POLL_BATCH }),
    );
    if (!rows.length) return;
    const locale = (await this.settings.get(tenantId)).defaultLocale;
    for (const row of rows) {
      try {
        await this.reconcileOne(tenantId, row, locale, now, result);
      } catch (e) {
        // Tek girişimdeki hata diğerlerini durdurmaz; girişim beklemede kalır.
        result.errors++;
        this.logger.error(`Bekleyen ödeme işlenemedi (${row.id}): ${(e as Error).message}`);
      }
    }
  }

  private async reconcileOne(tenantId: string, row: OnlinePayment, locale: string, now: Date, result: ReconcileResult) {
    const expired = now.getTime() - row.createdAt.getTime() >= ONLINE_PAYMENT_EXPIRE_MS;
    // Ödeme formu hiç açılamamış (belirteç yok): para çekilmiş olamaz; süre dolunca kapanır.
    if (!row.providerToken) {
      if (expired && (await this.close(tenantId, row, 'EXPIRED', 'NO_SESSION', null))) result.expired++;
      return;
    }
    const provider = this.gateway.get(row.mode as 'SANDBOX' | 'LIVE');
    if (!provider) {
      // Anahtar kaldırılmış: sorulamıyor. Para çekilmiş olabilir; kapatılmaz, anahtar gelince sorulur.
      result.errors++;
      this.logger.warn(`Bekleyen ödeme sorulamıyor, ödeme anahtarı tanımlı değil (${row.id}, ${row.mode})`);
      return;
    }
    // Girişimi açan sağlayıcı artık geçerli değil (sahte sağlayıcıyla açılmış eski girişim): para çekilmiş olamaz.
    if (provider.name !== row.provider) {
      if (expired && (await this.close(tenantId, row, 'EXPIRED', 'PROVIDER_CHANGED', null))) result.expired++;
      return;
    }
    result.checked++;
    let q: PaymentQueryResult;
    try {
      q = await provider.query(row.providerToken, row.conversationId, locale);
    } catch (e) {
      result.errors++;
      this.logger.error(`Bekleyen ödeme sorgulanamadı (${row.id}): ${(e as Error).message}`);
      return;
    }
    if (q.state === 'SUCCESS') {
      const outcome = await this.settle(tenantId, row, q, locale, 'poll');
      if (outcome === 'SUCCEEDED') result.succeeded++;
      else if (outcome === 'FAILED') result.failed++;
      return;
    }
    // Süre dolmadan kapatılmaz: müşteri hâlâ formda olabilir, reddedilen kartla yeniden deneyebilir.
    if (!expired) return;
    const status = q.state === 'FAILURE' ? 'FAILED' : 'EXPIRED';
    if (await this.close(tenantId, row, status, q.errorCode ?? 'EXPIRED', q.summary as Prisma.InputJsonValue)) {
      if (status === 'FAILED') result.failed++;
      else result.expired++;
    }
  }

  /** Ödenmemiş girişimi kapatır (yalnız hâlâ bekliyorsa; araya geri dönüş girdiyse dokunmaz). */
  private async close(tenantId: string, row: OnlinePayment, status: 'FAILED' | 'EXPIRED', errorCode: string, raw: Prisma.InputJsonValue | null) {
    return this.prisma.tx(tenantId, async (tx) => {
      const n = await tx.onlinePayment.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status, errorCode, ...(raw ? { rawResult: raw } : {}), completedAt: new Date() } });
      if (!n.count) return false;
      const after = { errorCode, customerId: row.customerId, amount: row.amount.toFixed(2), via: 'poll' };
      if (status === 'EXPIRED') await this.audit.log(tx, { tenantId, action: 'payment.online_expired', entityType: 'online_payment', entityId: row.id, after });
      else await this.audit.log(tx, { tenantId, action: 'payment.online_failed', entityType: 'online_payment', entityId: row.id, after });
      return true;
    });
  }
}

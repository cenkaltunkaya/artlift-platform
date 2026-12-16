import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { AccountService } from './account.service.js';
import { OnlinePaymentService } from './online-payment.service.js';
import { balancesOf, day, money, ZERO } from './ledger.js';

/** FULL: bakiye + hareketler + makbuzlar + ekstre PDF; BALANCE: yalnızca bakiye (bina ayarı açık sakin). */
export type PortalAccountLevel = 'FULL' | 'BALANCE';
type Access = { level: PortalAccountLevel; pay: boolean };

/**
 * Portal cari erişimi (Aşama 10). Bakiye cari düzeyindedir, bina başına bölünmez:
 * - `portal.account` izni olan rolün **cari** ataması → o cari.
 * - **Bina** ataması → yalnızca carinin tek (etkin) binası varsa; çok binalı caride tek bina yöneticisi görmez.
 * - Sakin: bina ayarı (residents_see_balance) açık ve cari tek binalıysa yalnızca bakiye.
 * - Görevli ve diğerleri: hiçbir şey. Kapsam dışı cari için 404 (varlığı sızmaz).
 * Ödeme (`portal.pay`) aynı kapsam kuralıyla, yalnızca FULL erişimde.
 */
@Injectable()
export class AccountPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly account: AccountService,
    private readonly online: OnlinePaymentService,
  ) {}

  async access(tx: Tx, auth: AuthContext): Promise<Map<string, Access>> {
    const out = new Map<string, Access>();
    const assignments = await tx.roleAssignment.findMany({
      where: { userId: auth.userId, role: { side: 'CUSTOMER', archivedAt: null } },
      select: { scopeType: true, scopeId: true, role: { select: { systemKey: true, permissions: { select: { permission: true } } } } },
    });
    const grant = (customerId: string, a: Access) => {
      const prev = out.get(customerId);
      if (!prev) return out.set(customerId, a);
      out.set(customerId, { level: prev.level === 'FULL' || a.level === 'FULL' ? 'FULL' : 'BALANCE', pay: prev.pay || a.pay });
    };
    for (const a of assignments) {
      if (!a.scopeId) continue;
      const perms = new Set(a.role.permissions.map((p) => p.permission));
      // Rolün izni ve kullanıcının etkin izni birlikte aranır (kişiye özel kısıtlama varsa o geçerli).
      const canAccount = perms.has('portal.account') && auth.permissions.has('portal.account');
      const canPay = canAccount && perms.has('portal.pay') && auth.permissions.has('portal.pay');
      if (a.scopeType === 'CUSTOMER') {
        if (canAccount) grant(a.scopeId, { level: 'FULL', pay: canPay });
        continue;
      }
      if (a.scopeType !== 'BUILDING') continue;
      const b = await tx.building.findUnique({ where: { id: a.scopeId }, select: { customerId: true, archivedAt: true, residentsSeeBalance: true } });
      if (!b || b.archivedAt) continue;
      const count = await tx.building.count({ where: { customerId: b.customerId, archivedAt: null } });
      if (count !== 1) continue;
      if (canAccount) grant(b.customerId, { level: 'FULL', pay: canPay });
      else if (a.role.systemKey === 'resident' && b.residentsSeeBalance) grant(b.customerId, { level: 'BALANCE', pay: false });
    }
    if (!out.size) return out;
    // Aday/arşivli cari portalda borç göstermez.
    const active = await tx.customer.findMany({ where: { id: { in: [...out.keys()] }, status: 'ACTIVE', archivedAt: null }, select: { id: true } });
    const ok = new Set(active.map((c) => c.id));
    for (const id of [...out.keys()]) if (!ok.has(id)) out.delete(id);
    return out;
  }

  private async require(tx: Tx, auth: AuthContext, customerId: string, need: 'FULL' | 'PAY') {
    const a = (await this.access(tx, auth)).get(customerId);
    if (!a || a.level !== 'FULL' || (need === 'PAY' && !a.pay)) throw Errors.notFound();
    return a;
  }

  /** Portal cari ekranı: erişebildiği carilerin bakiyesi; ödeme açık değilse firmanın IBAN bilgisi. */
  async home(auth: AuthContext) {
    const acc = await this.settings.accountSettings(auth.tenantId);
    const onlineEnabled = await this.online.enabled(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const access = await this.access(tx, auth);
      const ids = [...access.keys()];
      const customers = ids.length ? await tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
      const bal = await balancesOf(tx, ids);
      return {
        customers: customers.map((c) => {
          const a = access.get(c.id)!;
          return { id: c.id, name: c.name, balance: money(bal.get(c.id) ?? ZERO), level: a.level, canPay: a.pay && onlineEnabled };
        }),
        onlinePayment: onlineEnabled,
        bank: !onlineEnabled && acc.iban ? { bankName: acc.bankName, accountHolder: acc.accountHolder, iban: acc.iban } : null,
      };
    });
  }

  /** Hareketler (müşteri satırı: fatura no görünür; iç gerekçe, oluşturan, kaynak kimliği yok). */
  async statement(auth: AuthContext, customerId: string, from?: string, to?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.require(tx, auth, customerId, 'FULL');
      const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { id: true, name: true } });
      return { customer: c, ...(await this.account.statementTx(tx, customerId, from, to)) };
    });
  }

  async assertFull(auth: AuthContext, customerId: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.require(tx, auth, customerId, 'FULL'));
  }

  /** Makbuzlar (tahsilat listesi; personel, hesap, not yok). */
  async payments(auth: AuthContext, customerId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.require(tx, auth, customerId, 'FULL');
      const rows = await tx.payment.findMany({ where: { customerId }, orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }], take: 200, select: { id: true, number: true, paidOn: true, amount: true, currency: true, method: true, reversedAt: true } });
      return rows.map((p) => ({ id: p.id, number: p.number, paidOn: day(p.paidOn), amount: money(p.amount), currency: p.currency, method: p.method, status: p.reversedAt ? 'REVERSED' : 'ACTIVE' }));
    });
  }

  /** Makbuz PDF'i için kapsam: tahsilatın carisine FULL erişim. */
  async assertReceipt(auth: AuthContext, paymentId: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id: paymentId }, select: { customerId: true } });
      if (!p) throw Errors.notFound();
      await this.require(tx, auth, p.customerId, 'FULL');
    });
  }

  async pay(auth: AuthContext, customerId: string, amount: string | undefined, ip: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.require(tx, auth, customerId, 'PAY'));
    return this.online.start(auth, customerId, amount, ip);
  }
}

import { MANAGEMENT_ROLE_KEY, withManagedCustomers } from '../registry/managed-scope.js';
import { LIST_CAP } from '@artlift/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { AccountService } from './account.service.js';
import { OnlinePaymentService } from './online-payment.service.js';
import { balancesOf, day, money, ZERO } from './ledger.js';

/** FULL: bakiye + hareketler + makbuzlar + ekstre PDF (müşteri DTO'su; iç not, maliyet, oluşturan yok). */
export type PortalAccountLevel = 'FULL';
type Access = { level: PortalAccountLevel; pay: boolean };

/** Ekstreyi bina ayarına bağlı gören müşteri rolü (19.12.2026 Cenk): ödeme yapmaz. */
const RESIDENT_ROLE = 'resident';
/** Görevli (kapıcı) ekstreyi hiçbir durumda görmez (19.12.2026 Cenk: "hesap kitap işleri onu ilgilendirmiyor"). */
const NO_ACCOUNT_ROLES = new Set(['building_staff']);

/**
 * Portal cari erişimi (Aşama 10; sakin görünürlüğü 19.12.2026). Bakiye cari düzeyindedir, bina başına bölünmez:
 * - `portal.account` izni olan rolün **cari** ataması → o cari.
 * - **Bina** ataması → binanın carisi. Çok binalı caride de her bina yöneticisi carinin tamamını görür (23.12.2026 Cenk:
 *   "her binanın yöneticisi kendi carisine ait ekstre ya da diğer detayları görebilir"; her site ayrı cari olduğundan
 *   carinin binaları aynı sitenin bloklarıdır).
 * - Sakin: binasının ayarı (residents_see_balance, varsayılan açık) açıksa carinin ekstresini görür; çok
 *   binalı caride (site) de tüm carinin ekstresini görür (19.12.2026 Cenk);
 *   yöneticiyle aynı ekstreyi görür ama hiçbir zaman ödeme yapamaz (rolde `portal.pay` olsa bile).
 * - Görevli (kapıcı): rolde `portal.account` olsa bile hiçbir cariye ekstre erişimi almaz.
 * - Kapsam dışı cari için 404 (varlığı sızmaz).
 * Ödeme (`portal.pay`) aynı kapsam kuralıyla.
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
      out.set(customerId, { level: 'FULL', pay: prev.pay || a.pay });
    };
    for (const a of assignments) {
      if (!a.scopeId) continue;
      const perms = new Set(a.role.permissions.map((p) => p.permission));
      // Rolün izni ve kullanıcının etkin izni birlikte aranır (kişiye özel kısıtlama varsa o geçerli).
      const canAccount = perms.has('portal.account') && auth.permissions.has('portal.account');
      if (!canAccount || NO_ACCOUNT_ROLES.has(a.role.systemKey ?? '')) continue;
      const buildingUser = a.role.systemKey === RESIDENT_ROLE;
      const canPay = !buildingUser && perms.has('portal.pay') && auth.permissions.has('portal.pay');
      if (a.scopeType === 'CUSTOMER' && !buildingUser) {
        // Yönetim şirketi (ADR-0013): şirket yöneticisi, yönettiği her binanın (bağlı carinin) hesabını ayrı ayrı görür ve öder.
        const ids = a.role.systemKey === MANAGEMENT_ROLE_KEY ? await withManagedCustomers(tx, [a.scopeId]) : [a.scopeId];
        for (const id of ids) grant(id, { level: 'FULL', pay: canPay });
        continue;
      }
      // Bina ataması: yönetici binanın carisini görür (23.12.2026: çok binalı caride de). Sakin çok binalı caride (site)
      // de tüm carinin ekstresini görür (19.12.2026 Cenk), yeter ki kendi binasının ayarı açık olsun.
      const b =
        a.scopeType === 'BUILDING'
          ? await tx.building.findFirst({ where: { id: a.scopeId, archivedAt: null }, select: { customerId: true, residentsSeeBalance: true } })
          : a.scopeType === 'CUSTOMER'
            ? await tx.building.findFirst({ where: { customerId: a.scopeId, archivedAt: null }, select: { customerId: true, residentsSeeBalance: true } })
            : null;
      if (!b) continue;
      if (buildingUser && !b.residentsSeeBalance) continue;
      grant(b.customerId, { level: 'FULL', pay: canPay });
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
    if (!a || (need === 'PAY' && !a.pay)) throw Errors.notFound();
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
          // payer: ödeme bu kişinin işi mi (yönetici). Sakin/görevlide "Öde" ve IBAN gösterilmez.
          return { id: c.id, name: c.name, balance: money(bal.get(c.id) ?? ZERO), level: a.level, payer: a.pay, canPay: a.pay && onlineEnabled };
        }),
        onlinePayment: onlineEnabled,
        bank: !onlineEnabled && acc.iban && [...access.values()].some((a) => a.pay) ? { bankName: acc.bankName, accountHolder: acc.accountHolder, iban: acc.iban } : null,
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
      const rows = await tx.payment.findMany({ where: { customerId, deletedAt: null }, orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }], take: LIST_CAP.portalPayments, select: { id: true, number: true, paidOn: true, amount: true, currency: true, method: true, reversedAt: true } });
      return rows.map((p) => ({ id: p.id, number: p.number, paidOn: day(p.paidOn), amount: money(p.amount), currency: p.currency, method: p.method, status: p.reversedAt ? 'REVERSED' : 'ACTIVE' }));
    });
  }

  /** Makbuz PDF'i için kapsam: tahsilatın carisine FULL erişim. */
  async assertReceipt(auth: AuthContext, paymentId: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const p = await tx.payment.findUnique({ where: { id: paymentId }, select: { customerId: true, deletedAt: true } });
      if (!p || p.deletedAt) throw Errors.notFound();
      await this.require(tx, auth, p.customerId, 'FULL');
    });
  }

  async pay(auth: AuthContext, customerId: string, amount: string | undefined, ip: string) {
    await this.prisma.tx(auth.tenantId, (tx) => this.require(tx, auth, customerId, 'PAY'));
    return this.online.start(auth, customerId, amount, ip);
  }
}

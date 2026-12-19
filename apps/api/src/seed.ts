/**
 * İlk kurulum: Artlift firması, hazır rol şablonları, varsayılan merkez depo, merkez kasa ve ilk yetkili kullanıcı.
 * Tekrar çalıştırılabilir: var olan kayıtları değiştirmez, eksikleri ekler.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { normalizePhone, SYSTEM_ROLE_TEMPLATES, type Permission } from '@artlift/shared';
import { PrismaClient } from './generated/prisma/client.js';
import { hashPassword } from './auth/password.js';

const ROLE_NAMES: Record<string, { name: string; description: string }> = {
  owner: { name: 'Yetkili', description: 'Tüm işlemleri yapabilir. Yetkileri değiştirilemez.' },
  office: { name: 'Ofis Personeli', description: 'Ofis/idari personel.' },
  technician: { name: 'Teknisyen', description: 'Saha ekibi: bakım ve arıza işlemleri.' },
  warehouse: { name: 'Depo / Satın alma', description: 'Malzeme kartları, stok girişi/çıkışı, transfer, sayım, kritik stok ve sipariş listesi; alış fiyatlarını görür. Cari, teklif ve tahsilat yok.' },
  building_manager: { name: 'Bina Yöneticisi', description: 'Müşteri tarafı: binasının kayıtlarını görür, teklif onaylar.' },
  building_staff: { name: 'Görevli', description: 'Müşteri tarafı: bina görevlisi.' },
  resident: { name: 'Sakin', description: 'Müşteri tarafı: asansör kullanıcısı.' },
};

export async function seed(opts: {
  databaseUrl: string;
  tenant: { slug: string; name: string; domains?: string[] };
  owner?: { phone: string; password: string; firstName: string; lastName: string };
}) {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: opts.databaseUrl }) });
  try {
    const tenant = await prisma.tenant.upsert({
      where: { slug: opts.tenant.slug },
      update: {},
      create: {
        slug: opts.tenant.slug,
        name: opts.tenant.name,
        domains: opts.tenant.domains ?? [],
        settings: { primaryColor: '#3E6CBD', defaultLocale: 'tr' },
      },
    });
    const ownerHash = opts.owner ? await hashPassword(opts.owner.password) : null;
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;
      const roles: Record<string, string> = {};
      for (const t of SYSTEM_ROLE_TEMPLATES) {
        const label = ROLE_NAMES[t.key]!;
        const existing = await tx.role.findUnique({ where: { tenantId_systemKey: { tenantId: tenant.id, systemKey: t.key } } });
        if (existing) {
          roles[t.key] = existing.id;
          continue;
        }
        const perms: Permission[] = t.permissions === 'ALL' ? [] : t.permissions;
        const role = await tx.role.create({
          data: {
            tenantId: tenant.id,
            systemKey: t.key,
            name: label.name,
            description: label.description,
            side: t.side,
            webAccess: t.web,
            mobileAccess: t.mobile,
            permissions: { create: perms.map((p) => ({ tenantId: tenant.id, permission: p })) },
          },
        });
        roles[t.key] = role.id;
      }
      // Aşama 6: her firmanın bir varsayılan merkez deposu olur.
      if (!(await tx.depot.count({ where: { tenantId: tenant.id, isDefault: true } }))) {
        await tx.depot.create({ data: { tenantId: tenant.id, name: 'Merkez Depo', type: 'CENTRAL', isDefault: true } });
      }
      // Aşama 10: merkez kasa ve online ödeme hesabı.
      if (!(await tx.cashAccount.count({ where: { tenantId: tenant.id, isDefault: true } }))) {
        await tx.cashAccount.create({ data: { tenantId: tenant.id, type: 'CASH', name: 'Merkez Kasa', isDefault: true } });
      }
      if (!(await tx.cashAccount.count({ where: { tenantId: tenant.id, type: 'ONLINE', archivedAt: null } }))) {
        await tx.cashAccount.create({ data: { tenantId: tenant.id, type: 'ONLINE', name: 'Online ödeme' } });
      }
      let ownerId: string | null = null;
      if (opts.owner) {
        const phone = normalizePhone(opts.owner.phone);
        if (!phone) throw new Error('SEED_OWNER_PHONE geçersiz');
        const existing = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone } } });
        ownerId = existing?.id ?? null;
        if (!existing) {
          const u = await tx.user.create({
            data: {
              tenantId: tenant.id,
              firstName: opts.owner.firstName,
              lastName: opts.owner.lastName,
              phone,
              passwordHash: ownerHash!,
              mustChangePassword: true,
              roleAssignments: { create: { tenantId: tenant.id, roleId: roles.owner!, scopeType: 'TENANT' } },
            },
          });
          ownerId = u.id;
        }
      }
      return { roles, ownerId };
    });
    return { tenantId: tenant.id, ...result };
  } finally {
    await prisma.$disconnect();
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const env = process.env;
  const r = await seed({
    databaseUrl: env.APP_DATABASE_URL!,
    tenant: { slug: env.DEFAULT_TENANT_SLUG ?? 'artlift', name: 'Artlift Asansör', domains: (env.TENANT_DOMAINS ?? '').split(',').filter(Boolean) },
    owner: {
      phone: env.SEED_OWNER_PHONE!,
      password: env.SEED_OWNER_PASSWORD!,
      firstName: env.SEED_OWNER_FIRST_NAME ?? 'Yetkili',
      lastName: env.SEED_OWNER_LAST_NAME ?? 'Kullanıcı',
    },
  });
  console.log('Kurulum tamam:', JSON.stringify(r));
}

import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { contactListSchema, createContactSchema, searchKey, searchWords, updateContactSchema, type ContactKind } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { buildingSearch, customerSearch } from './views.js';
import { PortalService } from '../portal/portal.service.js';
import type { portalAddSchema } from '@artlift/shared';

type CreateInput = z.output<typeof createContactSchema>;
type UpdateInput = z.output<typeof updateContactSchema>;
type ListQuery = z.output<typeof contactListSchema>;

export const contactSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  kind: true,
  organization: true,
  note: true,
  archivedAt: true,
  version: true,
  createdAt: true,
} satisfies Prisma.ContactSelect;
export type ContactRow = Prisma.ContactGetPayload<{ select: typeof contactSelect }>;

/** Cari ve binada dönen kısa kişi bilgisi. */
export const contactRef = { select: { id: true, name: true, phone: true, email: true, archivedAt: true } } as const;

export function contactSearch(c: { name: string; phone?: string | null; email?: string | null; organization?: string | null }) {
  return searchKey(c.name, c.phone?.replace(/^\+90/, '0'), c.email, c.organization);
}

const clean = (name: string) => name.trim().replace(/\s+/g, ' ');

/**
 * Cari yetkilisi / bina yöneticisi için rehber kişisini bulur ya da açar (20.12.2026).
 * - `contactId` verilmişse o kişi (arşivde olmamalı).
 * - Yalnız ad verilmişse: arşivde olmayan, adı (sadeleştirilmiş) ve telefonu aynı kişi; yoksa yeni kişi.
 * Ad da boşsa null (bağlantı kaldırılır).
 */
export async function resolveContact(
  tx: Tx,
  audit: AuditService,
  ctx: { tenantId: string; userId: string | null; ip?: string },
  input: { contactId?: string | null; name?: string | null; phone?: string | null; email?: string | null; kind: ContactKind; source: 'customer' | 'building' | 'import' },
): Promise<ContactRow | null> {
  if (input.contactId) {
    const c = await tx.contact.findUnique({ where: { id: input.contactId }, select: contactSelect });
    if (!c || c.archivedAt) throw Errors.badRequest('CONTACT_NOT_FOUND');
    return c;
  }
  const name = input.name ? clean(input.name) : '';
  if (!name) return null;
  const key = searchKey(name);
  const phone = input.phone || null;
  const candidates = await tx.contact.findMany({ where: { archivedAt: null, phone }, select: contactSelect, orderBy: { createdAt: 'asc' }, take: 50 });
  const same = candidates.find((c) => searchKey(c.name) === key);
  if (same) {
    // Eşleşen kişinin e-postası boşsa formdakiyle tamamlanır.
    if (!same.email && input.email) {
      return tx.contact.update({ where: { id: same.id }, data: { email: input.email, search: contactSearch({ ...same, email: input.email }), version: { increment: 1 } }, select: contactSelect });
    }
    return same;
  }
  const data = { name, phone, email: input.email || null, kind: input.kind };
  const created = await tx.contact.create({ data: { tenantId: ctx.tenantId, ...data, search: contactSearch(data) }, select: contactSelect });
  await audit.log(tx, { tenantId: ctx.tenantId, userId: ctx.userId, action: 'contact.create', entityType: 'contact', entityId: created.id, after: { ...created, source: input.source }, ip: ctx.ip });
  return created;
}

/** Toplu aktarımdan sonra: yetkili/yönetici adı olup rehbere bağlanmamış cari ve binaları bağlar. */
export async function linkMissingContacts(tx: Tx, audit: AuditService, ctx: { tenantId: string; userId: string | null; ip?: string }) {
  const customers = await tx.customer.findMany({ where: { contactId: null, contactName: { not: null } }, select: { id: true, contactName: true, phone: true, email: true } });
  for (const c of customers) {
    const ct = await resolveContact(tx, audit, ctx, { name: c.contactName, phone: c.phone, email: c.email, kind: 'CUSTOMER_CONTACT', source: 'import' });
    if (ct) await tx.customer.update({ where: { id: c.id }, data: { contactId: ct.id, contactRole: 'CUSTOMER_CONTACT' } });
  }
  const buildings = await tx.building.findMany({ where: { managerContactId: null, managerName: { not: null } }, select: { id: true, managerName: true, managerPhone: true, managerEmail: true } });
  for (const b of buildings) {
    const ct = await resolveContact(tx, audit, ctx, { name: b.managerName, phone: b.managerPhone, email: b.managerEmail, kind: 'BUILDING_MANAGER', source: 'import' });
    if (ct) await tx.building.update({ where: { id: b.id }, data: { managerContactId: ct.id } });
  }
}

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly portal: PortalService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = searchWords(q.q);
      const rows = await tx.contact.findMany({
        where: {
          ...(q.archived === 'all' ? {} : q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null }),
          ...(q.kind ? { kind: q.kind } : {}),
          AND: words.map((w) => ({ search: { contains: w } })),
        },
        select: { ...contactSelect, ...this.linkSelect(true) },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
      });
      return { items: rows.slice(0, q.limit).map((r) => this.view(r)), hasMore: rows.length > q.limit };
    });
  }

  /** Kart: kişi + bağlantılar; portal yöneticisine (portal.manage) telefonla eşleşen portal hesabının durumu da döner. */
  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await this.find(tx, id);
      return { ...this.view(c), portal: auth.permissions.has('portal.manage') ? await this.portal.contactPortalStatus(tx, c.phone) : null };
    });
  }

  /** Kişi kartından "Portala ekle" (onay beklemez, şifre belirleme SMS'i gider). */
  addToPortal(auth: AuthContext, id: string, input: z.output<typeof portalAddSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.portal.addContact(tx, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, input, 'manual');
      const c = await this.find(tx, id);
      return { ...this.view(c), portal: await this.portal.contactPortalStatus(tx, c.phone) };
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const data = { ...input, name: clean(input.name) };
      const created = await tx.contact.create({ data: { tenantId: auth.tenantId, ...data, search: contactSearch(data) }, select: contactSelect });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contact.create', entityType: 'contact', entityId: created.id, after: created, ip });
      return this.view(await this.find(tx, created.id));
    });
  }

  /**
   * Kişi değişince bağlı kayıtlar da güncellenir: binaların yönetici adı/telefonu/e-postası, carilerin yetkili adı.
   * Carinin telefonu/e-postası yalnız eskiden kişininkiyle aynıysa değişir (carinin kendi santral numarası korunur).
   */
  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.contact.findUnique({ where: { id }, select: contactSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const { version: _v, ...data } = input;
      if (data.name !== undefined) data.name = clean(data.name);
      const merged = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) } as ContactRow;
      const after = await tx.contact.update({ where: { id }, data: { ...data, search: contactSearch(merged), version: { increment: 1 } }, select: contactSelect });
      const carried = await this.carry(tx, before, after);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'contact.update', entityType: 'contact', entityId: id, before, after: { ...after, ...(carried.customers || carried.buildings ? { carried } : {}) }, ip });
      return this.view(await this.find(tx, id));
    });
  }

  setArchived(auth: AuthContext, id: string, archived: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.contact.findUnique({ where: { id }, select: contactSelect });
      if (!before) throw Errors.notFound();
      if (Boolean(before.archivedAt) !== archived) {
        await tx.contact.update({ where: { id }, data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: archived ? 'contact.archive' : 'contact.restore', entityType: 'contact', entityId: id, before: { name: before.name, archivedAt: before.archivedAt }, after: { archived }, ip });
      }
      return this.view(await this.find(tx, id));
    });
  }

  private async carry(tx: Tx, before: ContactRow, after: ContactRow) {
    const out = { customers: 0, buildings: 0 };
    if (before.name === after.name && before.phone === after.phone && before.email === after.email) return out;
    const customers = await tx.customer.findMany({ where: { contactId: after.id }, select: { id: true, name: true, code: true, contactName: true, phone: true, email: true, taxNumber: true } });
    for (const c of customers) {
      const next = {
        contactName: after.name,
        phone: c.phone === before.phone ? after.phone : c.phone,
        email: c.email === before.email ? after.email : c.email,
      };
      await tx.customer.update({ where: { id: c.id }, data: { ...next, search: customerSearch({ ...c, ...next }), version: { increment: 1 } } });
      out.customers++;
    }
    const buildings = await tx.building.findMany({ where: { managerContactId: after.id }, select: { id: true, name: true, region: true, address: true, district: true } });
    for (const b of buildings) {
      await tx.building.update({
        where: { id: b.id },
        data: { managerName: after.name, managerPhone: after.phone, managerEmail: after.email, search: buildingSearch({ ...b, managerName: after.name }), version: { increment: 1 } },
      });
      out.buildings++;
    }
    return out;
  }

  private linkSelect(short: boolean) {
    return {
      customers: { where: { archivedAt: null }, select: { id: true, name: true, contactRole: true, status: true }, orderBy: { name: 'asc' as const }, ...(short ? { take: 5 } : {}) },
      buildings: { where: { archivedAt: null }, select: { id: true, name: true, customer: { select: { id: true, name: true, status: true } } }, orderBy: { name: 'asc' as const }, ...(short ? { take: 5 } : {}) },
    } satisfies Prisma.ContactSelect;
  }

  private async find(tx: Tx, id: string) {
    const c = await tx.contact.findUnique({ where: { id }, select: { ...contactSelect, ...this.linkSelect(false) } });
    if (!c) throw Errors.notFound();
    return c;
  }

  /** Kişi + nerede görevli olduğu (cari sıfatıyla, yöneticisi olduğu binalar). */
  private view(c: ContactRow & { customers: { id: string; name: string; contactRole: string | null; status: string }[]; buildings: { id: string; name: string; customer: { id: string; name: string; status: string } }[] }) {
    const { customers, buildings, ...rest } = c;
    return {
      ...rest,
      links: [
        ...customers.map((x) => ({ type: 'customer' as const, id: x.id, name: x.name, role: x.contactRole ?? 'CUSTOMER_CONTACT', customerName: null, prospect: x.status === 'PROSPECT' })),
        ...buildings.map((x) => ({ type: 'building' as const, id: x.id, name: x.name, role: 'BUILDING_MANAGER', customerName: x.customer.name === x.name ? null : x.customer.name, prospect: x.customer.status === 'PROSPECT' })),
      ],
    };
  }
}

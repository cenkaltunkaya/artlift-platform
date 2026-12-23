import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import {
  ANNOUNCEMENT_NOTIFICATION_TYPES,
  fillTemplate,
  maskPhone,
  smsLength,
  type AnnouncementLevel,
  type AnnouncementTarget,
  type CreateAnnouncementInput,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { enqueue, notifyUsers, tenantInfo } from '../messaging/outbox.js';
import { activeDevices, canReceiveApp } from '../messaging/app-push.js';
import { defaultTemplate } from '../messaging/texts.js';
import { announcementRecipients, normDistrict } from './recipients.js';

const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();

/** Müşteriye giden duyuru görünümü (oluşturan, hedef ve sayılar yok). */
export function customerAnnouncementView(a: { id: string; title: string; body: string; level: string; createdAt: Date }, readAt: Date | null) {
  return { id: a.id, title: a.title, body: a.body, level: a.level as AnnouncementLevel, createdAt: a.createdAt, readAt };
}

/**
 * 22.12.2026 (Cenk): panelden müşterilere duyuru. Gönderim tek işlemde: duyuru + alıcı satırları + zil bildirimi
 * (portal web zili ve uygulama bildirimi, `notifyUsers`) + isteğe bağlı SMS (giden kutusu). Duyuru değiştirilemez;
 * gönderim geçmişinde okundu sayısı görünür. Müşteri yalnız alıcı satırı olan duyuruyu görür.
 */
@Injectable()
export class AnnouncementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Gönderim önizlemesi: kaç kişiye gider, rol dağılımı, uygulama ve SMS sayıları. */
  preview(auth: AuthContext, target: AnnouncementTarget, sms: boolean, text?: { title?: string; body?: string }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const list = await announcementRecipients(tx, target);
      const byRole: Record<string, number> = {};
      for (const r of list) byRole[r.roleKey ?? 'other'] = (byRole[r.roleKey ?? 'other'] ?? 0) + 1;
      const devices = await activeDevices(tx, list.map((r) => r.userId));
      const smsTo = sms ? await this.smsTargets(tx, list) : [];
      const t = await tenantInfo(tx, auth.tenantId);
      const sample = this.smsText(t.companyName, t.defaultLocale, text?.title ?? '', text?.body ?? '');
      const segments = sms ? smsLength(sample).segments || 1 : 0;
      return {
        recipients: list.length,
        byRole,
        app: { users: new Set(devices.map((d) => d.userId)).size, pushOn: new Set(devices.filter(canReceiveApp).map((d) => d.userId)).size },
        sms: { enabled: sms, recipients: smsTo.length, segmentsEach: segments, segments: segments * smsTo.length },
      };
    });
  }

  /** SMS gidebilecek alıcılar: telefonu olan ve carisinin SMS ayarı açık olanlar. */
  private async smsTargets<T extends { userId: string; customerId: string; phone: string }>(tx: Tx, list: T[]): Promise<T[]> {
    const off = new Set(
      (await tx.customer.findMany({ where: { id: { in: [...new Set(list.map((r) => r.customerId))] }, smsEnabled: false }, select: { id: true } })).map((c) => c.id),
    );
    return list.filter((r) => r.phone && !off.has(r.customerId));
  }

  private smsText(company: string, locale: string, title: string, body: string) {
    const tpl = defaultTemplate('ANNOUNCEMENT', 'SMS', locale)?.body ?? '{company}: {title} {body}';
    return fillTemplate(tpl, { company, title, body });
  }

  async send(auth: AuthContext, input: CreateAnnouncementInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const list = await announcementRecipients(tx, input.target);
      if (!list.length) throw Errors.conflict('ANNOUNCEMENT_NO_RECIPIENTS');
      const id = uuidv7();
      await tx.announcement.create({
        data: { id, tenantId: auth.tenantId, title: input.title, body: input.body, level: input.level, target: input.target, sms: input.sms, recipientCount: list.length, createdById: auth.userId },
      });
      await tx.announcementRecipient.createMany({
        data: list.map((r) => ({ tenantId: auth.tenantId, announcementId: id, userId: r.userId, customerId: r.customerId, buildingId: r.buildingId, roleKey: r.roleKey })),
      });
      // Portal zili + uygulama bildirimi (seviyeye göre tür: kritik acil, sessiz saati aşar ve kapatılamaz).
      await notifyUsers(tx, auth.tenantId, list.map((r) => r.userId), ANNOUNCEMENT_NOTIFICATION_TYPES[input.level], { url: `/portal/messages?announcement=${id}`, announcementId: id, title: input.title, level: input.level });
      let smsCount = 0;
      if (input.sms) {
        for (const r of await this.smsTargets(tx, list)) {
          const [m] = await enqueue(tx, auth.tenantId, {
            kind: 'ANNOUNCEMENT',
            channels: ['SMS'],
            target: { type: 'USER', userId: r.userId, customerId: r.customerId, buildingId: r.buildingId },
            params: { title: input.title, body: input.body },
            urgent: input.level === 'CRITICAL',
            ref: { type: 'announcement', id },
            dedupe: `ANNOUNCEMENT:${id}:${r.userId}`,
            createdById: auth.userId,
          });
          if (m?.status === 'QUEUED') smsCount++;
        }
        await tx.announcement.update({ where: { id }, data: { smsCount } });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'announcement.send',
        entityType: 'announcement',
        entityId: id,
        after: { title: input.title, level: input.level, target: input.target, recipients: list.length, sms: input.sms, smsCount },
        ip,
      });
      return { id, recipients: list.length, smsCount };
    });
  }

  /** Gönderim geçmişi: en yeni üstte; alıcı ve okundu sayısı. */
  list(auth: AuthContext, cursor?: string, limit = 30) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.announcement.findMany({
        where: { archivedAt: null, ...(cursor ? { id: { lt: cursor } } : {}) },
        orderBy: { id: 'desc' },
        take: limit + 1,
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      });
      const page = rows.slice(0, limit);
      const reads = await tx.announcementRecipient.groupBy({ by: ['announcementId'], where: { announcementId: { in: page.map((r) => r.id) }, readAt: { not: null } }, _count: { _all: true } });
      const readOf = new Map(reads.map((r) => [r.announcementId, r._count._all]));
      return {
        items: page.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          level: a.level,
          target: a.target,
          sms: a.sms,
          recipientCount: a.recipientCount,
          readCount: readOf.get(a.id) ?? 0,
          smsCount: a.smsCount,
          createdAt: a.createdAt,
          createdBy: name(a.createdBy),
        })),
        nextCursor: rows.length > limit ? page.at(-1)!.id : null,
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const a = await tx.announcement.findUnique({ where: { id }, include: { createdBy: { select: { firstName: true, lastName: true } } } });
      if (!a || a.archivedAt) throw Errors.notFound();
      const recipients = await tx.announcementRecipient.findMany({
        where: { announcementId: id },
        include: { user: { select: { firstName: true, lastName: true, phone: true } } },
        orderBy: [{ readAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'asc' }],
        take: 2000,
      });
      const customers = new Map((await tx.customer.findMany({ where: { id: { in: [...new Set(recipients.map((r) => r.customerId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      const buildings = new Map((await tx.building.findMany({ where: { id: { in: [...new Set(recipients.map((r) => r.buildingId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      return {
        id: a.id,
        title: a.title,
        body: a.body,
        level: a.level,
        target: a.target,
        sms: a.sms,
        smsCount: a.smsCount,
        recipientCount: a.recipientCount,
        readCount: recipients.filter((r) => r.readAt).length,
        createdAt: a.createdAt,
        createdBy: name(a.createdBy),
        recipients: recipients.map((r) => ({
          userId: r.userId,
          name: name(r.user),
          phone: maskPhone(r.user.phone),
          roleKey: r.roleKey,
          customer: r.customerId ? { id: r.customerId, name: customers.get(r.customerId) ?? '' } : null,
          building: r.buildingId ? { id: r.buildingId, name: buildings.get(r.buildingId) ?? '' } : null,
          readAt: r.readAt,
        })),
      };
    });
  }

  /** Hedef seçici: ilçeler (bina sayısıyla) ve aramaya uyan cari, bina, portal kullanıcısı (ilk 10). */
  targets(auth: AuthContext, q: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const districtRows = await tx.building.groupBy({ by: ['district'], where: { archivedAt: null, district: { not: null }, customer: { status: 'ACTIVE', archivedAt: null } }, _count: { _all: true } });
      const districts = new Map<string, { name: string; buildings: number }>();
      for (const d of districtRows) {
        const key = normDistrict(d.district ?? '');
        if (!key) continue;
        const prev = districts.get(key);
        districts.set(key, { name: prev?.name ?? d.district!.trim(), buildings: (prev?.buildings ?? 0) + d._count._all });
      }
      const term = q.trim();
      const empty = { customers: [], buildings: [], users: [] };
      const found = term
        ? {
            customers: await tx.customer.findMany({ where: { archivedAt: null, status: 'ACTIVE', name: { contains: term, mode: 'insensitive' } }, select: { id: true, name: true }, take: 10, orderBy: { name: 'asc' } }),
            buildings: (
              await tx.building.findMany({ where: { archivedAt: null, customer: { status: 'ACTIVE', archivedAt: null }, name: { contains: term, mode: 'insensitive' } }, select: { id: true, name: true, district: true, customer: { select: { name: true } } }, take: 10, orderBy: { name: 'asc' } })
            ).map((b) => ({ id: b.id, name: b.name, district: b.district, customer: b.customer.name })),
            users: (
              await tx.user.findMany({
                where: {
                  status: 'ACTIVE',
                  archivedAt: null,
                  roleAssignments: { some: { role: { side: 'CUSTOMER', archivedAt: null } }, none: { role: { side: 'COMPANY' } } },
                  OR: [{ firstName: { contains: term, mode: 'insensitive' } }, { lastName: { contains: term, mode: 'insensitive' } }, { phone: { contains: term.replace(/\D/g, '') || term } }],
                },
                select: { id: true, firstName: true, lastName: true, phone: true },
                take: 10,
                orderBy: { firstName: 'asc' },
              })
            ).map((u) => ({ id: u.id, name: name(u), phone: maskPhone(u.phone) })),
          }
        : empty;
      return { districts: [...districts.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr')), ...found };
    });
  }

  // ---------- Müşteri tarafı ----------

  /** Kişiye gönderilmiş duyurular (yalnız kendi alıcı satırı olanlar). */
  mine(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.announcementRecipient.findMany({
        where: { userId: auth.userId, announcement: { archivedAt: null } },
        include: { announcement: { select: { id: true, title: true, body: true, level: true, createdAt: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return { items: rows.map((r) => customerAnnouncementView(r.announcement, r.readAt)), unread: rows.filter((r) => !r.readAt).length };
    });
  }

  unreadCount(tx: Tx, userId: string) {
    return tx.announcementRecipient.count({ where: { userId, readAt: null, announcement: { archivedAt: null } } });
  }

  /** Okundu: kişinin kendi satırı (başkasının duyurusu 404) ve aynı duyurunun zil bildirimi. */
  markRead(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.announcementRecipient.findUnique({ where: { announcementId_userId: { announcementId: id, userId: auth.userId } } });
      if (!r) throw Errors.notFound();
      const now = new Date();
      if (!r.readAt) await tx.announcementRecipient.update({ where: { id: r.id }, data: { readAt: now } });
      await tx.notification.updateMany({ where: { userId: auth.userId, readAt: null, data: { path: ['announcementId'], equals: id } }, data: { readAt: now } });
      return { id, readAt: r.readAt ?? now };
    });
  }
}

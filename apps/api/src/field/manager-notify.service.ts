import { Inject, Injectable } from '@nestjs/common';
import { kindDef, type MessageKind } from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { MessageService } from '../messaging/message.service.js';
import type { Attachment, EnqueueResult, OutboxChannel } from '../messaging/outbox.js';
import { dateText } from '../messaging/texts.js';

export { dateText };
export type SmsKind = MessageKind;

interface SendOpts {
  ref?: { type: string; id: string };
  /** Tekrar önleme anahtarı kökü (aynı olay aynı alıcıya iki kez yazılmaz). */
  dedupe?: string;
  date?: Date;
  attachments?: Attachment[];
  channels?: OutboxChannel[];
  urgent?: boolean;
  createdById?: string | null;
}

const queued = (rs: EnqueueResult[], channel: OutboxChannel) => rs.find((r) => r.channel === channel && r.status === 'QUEUED')?.to ?? null;

/**
 * Sahadan müşteriye ve personele giden mesajlar (Aşama 11: giden kutusu). Hepsi olayı yazan işlemle AYNI işlemde
 * kuyruğa yazılır (`tx`); gönderimi işçi yapar, istek SMS'i beklemez, gönderim hatası kaydı bozmaz.
 * Carinin "SMS gönderilsin" / "E-posta gönderilsin" ayarı kapalıysa mesaj "Atlandı" olarak kayda geçer.
 */
@Injectable()
export class ManagerNotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly messages: MessageService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Firmanın panel adresi: tanımlı alan adı, yoksa ilk izinli web adresi. */
  async origin(tenantId: string, tx?: Tx) {
    const t = await (tx ?? this.prisma.client).tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { domains: true } });
    return t.domains[0] ? `https://${t.domains[0]}` : this.env.WEB_ORIGINS.split(',')[0]!.trim();
  }

  /** Personele (nöbetçi, yetkililer) acil SMS. Dönen: kuyruğa yazılan SMS sayısı. */
  async toStaff(tx: Tx, tenantId: string, userIds: string[], kind: SmsKind, params: Record<string, string>, opts: SendOpts = {}) {
    let n = 0;
    for (const userId of [...new Set(userIds)]) {
      const rs = await this.messages.enqueue(tx, tenantId, {
        kind,
        channels: ['SMS'],
        target: { type: 'USER', userId },
        params,
        date: opts.date,
        urgent: opts.urgent ?? true,
        ref: opts.ref,
        dedupe: opts.dedupe,
      });
      if (queued(rs, 'SMS')) n++;
    }
    return n;
  }

  /** Tek bir telefona SMS (portal kaydı onayı/reddi, teklif, makbuz). `customerId` verilirse carinin SMS ayarı uygulanır. */
  async toPhone(tx: Tx, tenantId: string, phone: string, kind: SmsKind, params: Record<string, string>, opts: SendOpts & { customerId?: string | null; buildingId?: string | null } = {}) {
    const rs = await this.messages.enqueue(tx, tenantId, {
      kind,
      channels: opts.channels ?? ['SMS'],
      target: { type: 'PHONE', phone, customerId: opts.customerId, buildingId: opts.buildingId },
      params,
      date: opts.date,
      urgent: opts.urgent,
      ref: opts.ref,
      dedupe: opts.dedupe,
      createdById: opts.createdById,
    });
    return queued(rs, 'SMS');
  }

  /**
   * Bina yöneticisine (yoksa cariye) SMS + e-posta (türün kanalları). Carinin ayarı kapalıysa veya cari aday ise
   * gönderilmez (kayda "Atlandı" yazılır). Dönen: kuyruğa yazılan telefon ve e-posta.
   */
  async toBuildingManager(tx: Tx, tenantId: string, buildingId: string, kind: SmsKind, params: Record<string, string>, opts: SendOpts = {}) {
    const b = await tx.building.findUnique({ where: { id: buildingId }, select: { name: true } });
    if (!b) return { sms: null, email: null };
    const rs = await this.messages.enqueue(tx, tenantId, {
      kind,
      channels: opts.channels ?? [...kindDef(kind).channels],
      target: { type: 'BUILDING_MANAGER', buildingId },
      params: { building: b.name, ...params },
      date: opts.date,
      urgent: opts.urgent,
      ref: opts.ref,
      dedupe: opts.dedupe,
      attachments: opts.attachments,
      createdById: opts.createdById,
    });
    return { sms: queued(rs, 'SMS'), email: queued(rs, 'EMAIL') };
  }

  /**
   * Bakım/arıza kapandı: imza alınamadıysa yöneticiye forma bağlantılı SMS (bugünkü gibi); imzalı ya da imzasız,
   * yöneticiye formun PDF'i ekli e-posta (Aşama 11). Form çekimsiz telefondan ikinci kez gelse de ikinci mesaj yazılmaz.
   */
  async formCompleted(tx: Tx, tenantId: string, type: 'maintenance' | 'fault', id: string, signed: boolean) {
    const rec =
      type === 'maintenance'
        ? await tx.maintenance.findUnique({ where: { id }, select: { number: true, completedAt: true, publicToken: true, elevator: { select: { name: true, buildingId: true } } } })
        : await tx.fault.findUnique({ where: { id }, select: { number: true, resolvedAt: true, publicToken: true, elevator: { select: { name: true, buildingId: true } } } });
    if (!rec?.publicToken) return;
    const when = ('completedAt' in rec ? rec.completedAt : rec.resolvedAt) ?? new Date();
    const link = `${await this.origin(tenantId, tx)}/f/${rec.publicToken}`;
    const params = { number: rec.number ?? '', elevator: rec.elevator.name, link };
    const ref = { type, id };
    if (!signed) {
      const kind = type === 'maintenance' ? 'MAINTENANCE_UNSIGNED' : 'FAULT_UNSIGNED';
      const r = await this.toBuildingManager(tx, tenantId, rec.elevator.buildingId, kind, params, { date: when, ref, dedupe: `${kind}:${id}`, channels: ['SMS'] });
      if (r.sms) {
        if (type === 'maintenance') await tx.maintenance.update({ where: { id }, data: { managerSmsAt: new Date() } });
        else await tx.fault.update({ where: { id }, data: { managerSmsAt: new Date() } });
        await this.audit.log(tx, { tenantId, action: `${type}.manager_sms`, entityType: type, entityId: id, after: { phone: r.sms } });
      }
    }
    const kind = type === 'maintenance' ? 'MAINTENANCE_FORM' : 'FAULT_FORM';
    await this.toBuildingManager(tx, tenantId, rec.elevator.buildingId, kind, params, {
      date: when,
      ref,
      dedupe: `${kind}:${id}`,
      channels: ['EMAIL'],
      attachments: [{ type: type === 'maintenance' ? 'MAINTENANCE' : 'FAULT', id }],
    });
  }

  /**
   * Mahsur kalmalı arıza üstlenilince "ekip yolda" (acil): bina yöneticisine ve portaldan bildirdiyse bildiren kişiye.
   * Aynı numaraya iki kez gitmez (tekrar önleme anahtarı alıcıyı içerir).
   */
  async onTheWay(tx: Tx, tenantId: string, faultId: string) {
    const f = await tx.fault.findUnique({
      where: { id: faultId },
      select: { number: true, source: true, openedById: true, elevator: { select: { buildingId: true, building: { select: { customerId: true } } } } },
    });
    if (!f) return;
    const opts = { ref: { type: 'fault', id: faultId }, dedupe: `FAULT_ON_THE_WAY:${faultId}`, channels: ['SMS'] as OutboxChannel[], urgent: true };
    await this.toBuildingManager(tx, tenantId, f.elevator.buildingId, 'FAULT_ON_THE_WAY', { number: f.number }, opts);
    if (f.source === 'PORTAL') {
      const b = await tx.building.findUnique({ where: { id: f.elevator.buildingId }, select: { name: true } });
      await this.messages.enqueue(tx, tenantId, {
        kind: 'FAULT_ON_THE_WAY',
        channels: ['SMS'],
        target: { type: 'USER', userId: f.openedById, customerId: f.elevator.building.customerId, buildingId: f.elevator.buildingId },
        params: { building: b?.name ?? '', number: f.number },
        urgent: true,
        ref: opts.ref,
        dedupe: opts.dedupe,
      });
    }
  }
}

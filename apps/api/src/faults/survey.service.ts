import { Body, Controller, Get, HttpCode, Injectable, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { istanbulDate, SURVEY_INTERVAL_DAYS, SURVEY_LINK_DAYS, SURVEY_LOW_NOTIFICATION, SURVEY_LOW_RATING, SURVEY_TOKEN_RE, surveyAnswerSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import { CurrentTenant, Public, requestMeta, type AppRequest, type TenantContext } from '../common/request.js';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { usersWithPermission } from '../contracts/common.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { newPublicToken } from '../field/uploads.js';
import { notifyUsers, tenantInfo } from '../messaging/outbox.js';

const DAY_MS = 86_400_000;

/**
 * Ar-Ge tur 11 — arıza sonrası memnuniyet anketi (docs/01 "Ar-Ge tur 11", "Anket:" maddeleri).
 * Sahada kapatılan arızada (ofisten "Arızayı gider" ve iptal hariç), ayar açıksa, bina yöneticisinin telefonuna (yoksa
 * gönderilmez; cari telefonuna ya da bildiren kişiye düşmez) tek soruluk SMS bağlantısı. Aynı binaya en çok 30 günde bir.
 * Bağlantı oturumsuzdur: anahtar tahmin edilemez, 14 gün geçerli, tek kez yanıtlanır; firma adresten (RLS) gelir.
 */
@Injectable()
export class SurveyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: ManagerNotifyService,
  ) {}

  /**
   * Arızanın kapatıldığı işlemin içinde çağrılır. SMS giden kutusuna yazılırsa (sessiz saatte bekleyen de dahil) anket
   * kaydı açılır; carinin SMS ayarı kapalı, tür kapatılmış ya da numara yoksa anket açılmaz (30 gün kuralını tüketmez).
   * Dönen: anket açıldı mı.
   */
  async afterFieldClose(tx: Tx, tenantId: string, faultId: string, now = new Date()): Promise<boolean> {
    const t = await tenantInfo(tx, tenantId);
    if (!t.messaging.surveyEnabled) return false;
    const f = await tx.fault.findUnique({
      where: { id: faultId },
      select: {
        number: true,
        status: true,
        officeClosedById: true,
        survey: { select: { id: true } },
        elevator: { select: { building: { select: { id: true, name: true, customerId: true, managerPhone: true } } } },
      },
    });
    if (!f || f.status !== 'RESOLVED' || f.officeClosedById || f.survey) return false;
    const b = f.elevator.building;
    if (!b.managerPhone) return false;
    const recent = await tx.faultSurvey.count({ where: { buildingId: b.id, sentAt: { gt: new Date(now.getTime() - SURVEY_INTERVAL_DAYS * DAY_MS) } } });
    if (recent) return false;
    const token = newPublicToken();
    const link = `${await this.notify.origin(tenantId, tx)}/anket/${token}`;
    const phone = await this.notify.toPhone(tx, tenantId, b.managerPhone, 'FAULT_SURVEY', { building: b.name, number: f.number, link }, {
      customerId: b.customerId,
      buildingId: b.id,
      ref: { type: 'fault', id: faultId },
      dedupe: `FAULT_SURVEY:${faultId}`,
    });
    if (!phone) return false;
    const s = await tx.faultSurvey.create({
      data: { tenantId, faultId, buildingId: b.id, token, phone, sentAt: now, expiresAt: new Date(now.getTime() + SURVEY_LINK_DAYS * DAY_MS) },
      select: { id: true },
    });
    await this.audit.log(tx, { tenantId, action: 'fault.survey_sent', entityType: 'fault', entityId: faultId, after: { surveyId: s.id, number: f.number, phone } });
    return true;
  }

  private async load(tx: Tx, token: string) {
    if (!SURVEY_TOKEN_RE.test(token)) return null;
    return tx.faultSurvey.findUnique({
      where: { token },
      select: {
        id: true,
        faultId: true,
        expiresAt: true,
        answeredAt: true,
        rating: true,
        fault: { select: { number: true, resolvedAt: true, deletedAt: true, elevator: { select: { name: true, building: { select: { name: true } } } } } },
      },
    });
  }

  /** Oturumsuz anket sayfası: yalnız firma adı, bina/asansör adı, arıza numarası ve kapanış günü (kişi/telefon/ücret yok). */
  async publicInfo(tenant: TenantContext, token: string, now = new Date()) {
    return this.prisma.tx(tenant.id, async (tx) => {
      const s = await this.load(tx, token);
      if (!s || s.fault.deletedAt) throw Errors.notFound();
      const t = await tenantInfo(tx, tenant.id);
      return {
        company: t.companyName,
        building: s.fault.elevator.building.name,
        elevator: s.fault.elevator.name,
        number: s.fault.number,
        resolvedOn: s.fault.resolvedAt ? istanbulDate(s.fault.resolvedAt) : null,
        answered: Boolean(s.answeredAt),
        rating: s.rating,
        expired: !s.answeredAt && s.expiresAt.getTime() <= now.getTime(),
      };
    });
  }

  /** Tek kez yanıtlanır (koşullu güncelleme; ikinci yanıt 409). Puan ≤ 2 ise arıza atama yetkisi olanlara bir kez bildirim. */
  async answer(tenant: TenantContext, token: string, input: z.output<typeof surveyAnswerSchema>, ip: string, now = new Date()) {
    return this.prisma.tx(tenant.id, async (tx) => {
      const s = await this.load(tx, token);
      if (!s || s.fault.deletedAt) throw Errors.notFound();
      if (s.answeredAt) throw Errors.conflict('SURVEY_ALREADY_ANSWERED');
      if (s.expiresAt.getTime() <= now.getTime()) throw Errors.conflict('SURVEY_EXPIRED');
      const { count } = await tx.faultSurvey.updateMany({
        where: { id: s.id, answeredAt: null, expiresAt: { gt: now } },
        data: { answeredAt: now, rating: input.rating, comment: input.comment },
      });
      if (!count) throw Errors.conflict('SURVEY_ALREADY_ANSWERED');
      await this.audit.log(tx, { tenantId: tenant.id, action: 'fault.survey_answer', entityType: 'fault', entityId: s.faultId, after: { surveyId: s.id, rating: input.rating, comment: input.comment.length > 0 }, ip });
      if (input.rating <= SURVEY_LOW_RATING) {
        const { count: first } = await tx.faultSurvey.updateMany({ where: { id: s.id, lowAlertAt: null }, data: { lowAlertAt: now } });
        if (first)
          await notifyUsers(tx, tenant.id, await usersWithPermission(tx, 'fault.assign'), SURVEY_LOW_NOTIFICATION, {
            faultId: s.faultId,
            number: s.fault.number,
            rating: input.rating,
            building: s.fault.elevator.building.name,
            elevator: s.fault.elevator.name,
          });
      }
      return { ok: true, rating: input.rating };
    });
  }

  /** Arıza ayrıntısı (yalnız arıza okuma izni olan ofis): anket durumu, puan ve yorum. Telefon ve anahtar dönmez. */
  async forFault(tx: Tx, faultId: string, now = new Date()) {
    const s = await tx.faultSurvey.findUnique({ where: { faultId }, select: { sentAt: true, expiresAt: true, answeredAt: true, rating: true, comment: true } });
    if (!s) return null;
    return {
      sentAt: s.sentAt,
      answeredAt: s.answeredAt,
      rating: s.rating,
      comment: s.comment,
      status: s.answeredAt ? ('ANSWERED' as const) : s.expiresAt.getTime() <= now.getTime() ? ('EXPIRED' as const) : ('WAITING' as const),
    };
  }
}

/** Oturumsuz anket bağlantısı (/anket/<anahtar> sayfası bu uçları çağırır). */
@Controller('public/surveys')
export class PublicSurveyController {
  constructor(private readonly surveys: SurveyService) {}

  @Public()
  @Throttle({ default: { limit: limit(60), ttl: 60_000 } })
  @Get(':token')
  info(@CurrentTenant() tenant: TenantContext, @Param('token') token: string) {
    return this.surveys.publicInfo(tenant, token);
  }

  @Public()
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  @Post(':token')
  @HttpCode(200)
  answer(@CurrentTenant() tenant: TenantContext, @Param('token') token: string, @Body(new ZodPipe(surveyAnswerSchema)) body: z.output<typeof surveyAnswerSchema>, @Req() req: AppRequest) {
    return this.surveys.answer(tenant, token, body, requestMeta(req).ip);
  }
}

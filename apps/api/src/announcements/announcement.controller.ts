import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { announcementPreviewSchema, announcementTargetSearchSchema, createAnnouncementSchema, withdrawAnnouncementSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { assertCompanyUser } from '../staff/common.js';
import { PrismaService } from '../db/prisma.service.js';
import { AnnouncementService } from './announcement.service.js';
import { ConversationService } from '../conversations/conversation.service.js';

const listSchema = z.object({ cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(30) });
const previewSchema = announcementPreviewSchema.extend({ title: z.string().max(80).optional(), body: z.string().max(1000).optional() });

/** 22.12.2026: panelden müşterilere duyuru (announcement.manage; Yetkili + Ofis). Yalnız firma kullanıcıları. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementService) {}

  @Get()
  @RequirePermission('announcement.manage')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(listSchema)) q: z.output<typeof listSchema>) {
    assertCompanyUser(auth);
    return this.announcements.list(auth, q.cursor, q.limit);
  }

  @Get('targets')
  @RequirePermission('announcement.manage')
  targets(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(announcementTargetSearchSchema)) q: z.output<typeof announcementTargetSearchSchema>) {
    assertCompanyUser(auth);
    return this.announcements.targets(auth, q.q);
  }

  @Post('preview')
  @RequirePermission('announcement.manage')
  @HttpCode(200)
  preview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(previewSchema)) body: z.output<typeof previewSchema>) {
    assertCompanyUser(auth);
    return this.announcements.preview(auth, body.target, body.sms, { title: body.title, body: body.body });
  }

  @Post()
  @RequirePermission('announcement.manage')
  send(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createAnnouncementSchema)) body: z.output<typeof createAnnouncementSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.announcements.send(auth, body, requestMeta(req).ip);
  }

  /** Denetim 24.12.2026 (backend-saha-16): gönderilen duyuruyu geri çek (müşteri artık görmez; giden SMS geri alınamaz). */
  @Post(':id/withdraw')
  @RequirePermission('announcement.manage')
  @HttpCode(200)
  withdraw(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(withdrawAnnouncementSchema)) body: z.output<typeof withdrawAnnouncementSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.announcements.withdraw(auth, id, body.reason, requestMeta(req).ip);
  }

  @Get(':id')
  @RequirePermission('announcement.manage')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.announcements.get(auth, id);
  }
}

/** Müşteri tarafı: kendisine gönderilen duyurular ve okundu işareti (portal.read; tüm müşteri rolleri). */
@Controller('portal/announcements')
export class PortalAnnouncementsController {
  constructor(private readonly announcements: AnnouncementService) {}

  @Get()
  @RequirePermission('portal.read')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.announcements.mine(auth);
  }

  @Post(':id/read')
  @RequirePermission('portal.read')
  @HttpCode(200)
  read(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.announcements.markRead(auth, id);
  }
}

/**
 * Müşterinin Mesajlar rozeti: okunmamış duyuru sayısı (müşteri mesajları eklendiğinde yanıtı okunmamış konuşmalar da).
 * Tüm müşteri rolleri (portal.read).
 */
@Controller('portal/inbox')
export class PortalInboxController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly announcements: AnnouncementService,
    private readonly conversations: ConversationService,
  ) {}

  @Get()
  @RequirePermission('portal.read')
  summary(@CurrentAuth() auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const announcements = await this.announcements.unreadCount(tx, auth.userId);
      // Kişinin rolünde portal.message yoksa (firma kapattıysa) konuşma sayısı sorulmaz.
      const conversations = auth.permissions.has('portal.message') ? await this.conversations.customerUnread(tx, auth.userId) : 0;
      return { announcements, conversations, total: announcements + conversations };
    });
  }
}

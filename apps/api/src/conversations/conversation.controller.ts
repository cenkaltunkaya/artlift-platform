import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { assignConversationSchema, conversationListSchema, conversationMessageSchema, createConversationSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { assertCompanyUser } from '../staff/common.js';
import { ConversationService } from './conversation.service.js';

const customerMessageSchema = conversationMessageSchema.pick({ body: true });
const summarySchema = z.object({ customerId: z.uuid().optional() });

/**
 * 22.12.2026: "Müşteri mesajları" gelen kutusu (personel). Görme kapsamı servis içinde (conversation.read hepsi;
 * yalnız conversation.reply olan teknisyen kendi konuşmaları). Atama conversation.manage.
 */
@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationService) {}

  @Get()
  @RequirePermission('conversation.reply')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(conversationListSchema)) q: z.output<typeof conversationListSchema>) {
    assertCompanyUser(auth);
    return this.conversations.list(auth, q);
  }

  @Get('summary')
  @RequirePermission('conversation.reply')
  summary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(summarySchema)) q: z.output<typeof summarySchema>) {
    assertCompanyUser(auth);
    return this.conversations.summary(auth, q.customerId);
  }

  @Get('assignees')
  @RequirePermission('conversation.manage')
  assignees(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.conversations.assignees(auth);
  }

  @Get(':id')
  @RequirePermission('conversation.reply')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.conversations.get(auth, id);
  }

  @Post(':id/messages')
  @RequirePermission('conversation.reply')
  reply(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(conversationMessageSchema)) body: z.output<typeof conversationMessageSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.conversations.reply(auth, id, body.body, body.internal, requestMeta(req).ip);
  }

  @Post(':id/resolve')
  @RequirePermission('conversation.reply')
  @HttpCode(200)
  resolve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.conversations.setStatus(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/reopen')
  @RequirePermission('conversation.reply')
  @HttpCode(200)
  reopen(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.conversations.setStatus(auth, id, false, requestMeta(req).ip);
  }

  @Post(':id/assign')
  @RequirePermission('conversation.manage')
  @HttpCode(200)
  assign(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assignConversationSchema)) body: z.output<typeof assignConversationSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.conversations.assign(auth, id, body.assigneeId, requestMeta(req).ip);
  }
}

/** Müşteri tarafı: kendi konuşmaları (portal.message; tüm müşteri rolleri). */
@Controller('portal/conversations')
export class PortalConversationsController {
  constructor(private readonly conversations: ConversationService) {}

  @Get()
  @RequirePermission('portal.message')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.conversations.mine(auth);
  }

  @Get('options')
  @RequirePermission('portal.message')
  options(@CurrentAuth() auth: AuthContext) {
    return this.conversations.options(auth);
  }

  @Post()
  @RequirePermission('portal.message')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createConversationSchema)) body: z.output<typeof createConversationSchema>, @Req() req: AppRequest) {
    return this.conversations.create(auth, body, requestMeta(req).ip);
  }

  @Get(':id')
  @RequirePermission('portal.message')
  thread(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.thread(auth, id);
  }

  @Post(':id/messages')
  @RequirePermission('portal.message')
  reply(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(customerMessageSchema)) body: z.output<typeof customerMessageSchema>, @Req() req: AppRequest) {
    return this.conversations.customerReply(auth, id, body.body, requestMeta(req).ip);
  }
}

import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  emailStatementSchema,
  messageKindEnabledSchema,
  messageListSchema,
  messageTemplatePreviewSchema,
  messageTemplateSchema,
  messagingSettingsSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  resendMessageSchema,
  updatePreferencesSchema,
  usageQuerySchema,
  type MessageListQuery,
} from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { Errors } from '../common/errors.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, CurrentTenant, Public, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext, CustomerAccess } from '../common/request.js';
import { ManagerNotifyService } from '../field/manager-notify.service.js';
import { MessageService } from './message.service.js';

const optionalTemplate = messageTemplateSchema.partial({ body: true }).optional();

/** Aşama 11: mesaj geçmişi, yeniden gönderme, SMS kullanımı, mesaj ayarları ve metinleri (ofis/yetkili). */
@Controller()
export class MessagesController {
  constructor(
    private readonly messages: MessageService,
    private readonly notify: ManagerNotifyService,
  ) {}

  @Get('messages')
  @RequirePermission('message.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(messageListSchema)) q: MessageListQuery) {
    return this.messages.list(auth, q);
  }

  @Get('messages/usage')
  @RequirePermission('message.read')
  usage(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(usageQuerySchema)) q: z.output<typeof usageQuerySchema>) {
    return this.messages.usage(auth, q.month);
  }

  @Get('messages/:id')
  @RequirePermission('message.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.messages.get(auth, id);
  }

  @Post('messages/:id/resend')
  @RequirePermission('message.resend')
  @HttpCode(201)
  resend(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(resendMessageSchema)) body: z.output<typeof resendMessageSchema>, @Req() req: AppRequest) {
    return this.messages.resend(auth, id, body.confirm, requestMeta(req).ip);
  }

  /**
   * Denetim 24.12.2026 (urun-10): e-posta servisi kurulu mu? "E-postayla gönder" düğmeleri kurulu değilken uyarır.
   * Yalnız evet/hayır döner (sağlayıcı adı, anahtar yok); en az bir izni olan firma personeline açıktır.
   */
  @Get('message-channels')
  channels(@CurrentAuth() auth: AuthContext) {
    if (auth.customer || auth.permissions.size === 0) throw Errors.forbidden();
    return this.messages.channelStatus();
  }

  /** Sessiz saat, SMS sınırı, gönderen bilgileri: ofis görür, yalnız yetkili (message.settings) değiştirir. */
  @Get('settings/messaging')
  async settings(@CurrentAuth() auth: AuthContext) {
    if (!auth.permissions.has('message.settings') && !auth.permissions.has('message.read')) throw Errors.forbidden();
    // Aşama 14: uygulama bildirimi açık bina yöneticisi sayısı (yalnız sayı; kayıtta saklanmaz).
    const [settings, appManagerCount] = await Promise.all([this.messages.settings(auth.tenantId), this.messages.appManagerCount(auth.tenantId)]);
    return { ...settings, appManagerCount };
  }

  @Put('settings/messaging')
  @RequirePermission('message.settings')
  updateSettings(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(messagingSettingsSchema)) body: z.output<typeof messagingSettingsSchema>, @Req() req: AppRequest) {
    return this.messages.updateSettings(auth, body, requestMeta(req).ip);
  }

  @Get('message-templates')
  @RequirePermission('message.settings')
  templates(@CurrentAuth() auth: AuthContext) {
    return this.messages.templates(auth);
  }

  /** Canlı önizleme: doğrulama sorunları, örnek değerlerle metin, SMS karakter/parça sayısı (Türkçe harfler düz harfe çevrilmiş). */
  @Post('message-templates/preview')
  @RequirePermission('message.settings')
  @HttpCode(200)
  preview(@Body(new ZodPipe(messageTemplatePreviewSchema)) body: z.output<typeof messageTemplatePreviewSchema>) {
    return this.messages.preview(body.kind, body.channel, body);
  }

  /** Kapatılabilir mesajı aç/kapat (yalnız yetkili). Kapatılamaz türde 404. */
  @Put('message-templates/:kind/enabled')
  @RequirePermission('message.settings')
  setKindEnabled(@CurrentAuth() auth: AuthContext, @Param('kind') kind: string, @Body(new ZodPipe(messageKindEnabledSchema)) body: z.output<typeof messageKindEnabledSchema>, @Req() req: AppRequest) {
    return this.messages.setKindEnabled(auth, kind, body.enabled, requestMeta(req).ip);
  }

  @Put('message-templates/:kind/:channel/:locale')
  @RequirePermission('message.settings')
  saveTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param('kind') kind: string,
    @Param('channel') channel: string,
    @Param('locale') locale: string,
    @Body(new ZodPipe(messageTemplateSchema)) body: z.output<typeof messageTemplateSchema>,
    @Req() req: AppRequest,
  ) {
    return this.messages.saveTemplate(auth, kind, channel, locale, body, requestMeta(req).ip);
  }

  @Post('message-templates/:kind/:channel/:locale/reset')
  @RequirePermission('message.settings')
  @HttpCode(200)
  resetTemplate(@CurrentAuth() auth: AuthContext, @Param('kind') kind: string, @Param('channel') channel: string, @Param('locale') locale: string, @Req() req: AppRequest) {
    return this.messages.resetTemplate(auth, kind, channel, locale, requestMeta(req).ip);
  }

  /** "Kendime deneme gönder" (gövde boşsa kayıtlı metin). */
  @Post('message-templates/:kind/:channel/:locale/test')
  @RequirePermission('message.settings')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @HttpCode(201)
  testTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param('kind') kind: string,
    @Param('channel') channel: string,
    @Param('locale') locale: string,
    @Body(new ZodPipe(optionalTemplate)) body: z.output<typeof optionalTemplate>,
    @Req() req: AppRequest,
  ) {
    return this.messages.testTemplate(auth, kind, channel, locale, body?.body ? { subject: body.subject, body: body.body } : null, requestMeta(req).ip);
  }

  /** Cari kartı: "e-posta adresi hatalı" / abonelikten çıktı uyarıları. */
  @Get('customers/:id/email-status')
  @RequirePermission('customer.read')
  emailStatus(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.messages.emailStatus(auth, id);
  }

  @Post('email-suppressions/:id/lift')
  @RequirePermission('customer.update')
  @HttpCode(200)
  lift(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.messages.liftSuppression(auth, id, requestMeta(req).ip);
  }

  /** Ekstreyi carinin e-postasına PDF ekli gönder (elle). */
  @Post('account/customers/:id/statement/email')
  @RequirePermission('account.read')
  @HttpCode(201)
  emailStatement(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(emailStatementSchema)) body: z.output<typeof emailStatementSchema>, @Req() req: AppRequest) {
    return this.messages.emailStatement(auth, id, body.from, body.to, requestMeta(req).ip);
  }

  /** Teklif PDF'ini e-postayla gönder (elle; aday cariye de). */
  @Post('quotes/:id/email')
  @RequirePermission('quote.send')
  @HttpCode(201)
  async emailQuote(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.messages.emailQuote(auth, id, await this.notify.origin(auth.tenantId), requestMeta(req).ip);
  }

  /** Personel listesi: kimin anlık bildirimi açık. */
  @Get('push-subscriptions/summary')
  @RequirePermission('user.read')
  pushStatus(@CurrentAuth() auth: AuthContext) {
    return this.messages.pushStatus(auth);
  }
}

/** Kişinin kendi bildirim tercihleri ve anlık bildirim abonelikleri. */
@Controller('me')
@CustomerAccess()
export class MeNotificationsController {
  constructor(private readonly messages: MessageService) {}

  @Get('notification-preferences')
  preferences(@CurrentAuth() auth: AuthContext) {
    return this.messages.preferences(auth);
  }

  @Put('notification-preferences')
  updatePreferences(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(updatePreferencesSchema)) body: z.output<typeof updatePreferencesSchema>, @Req() req: AppRequest) {
    return this.messages.updatePreferences(auth, body, requestMeta(req).ip);
  }

  /** Tarayıcının abone olması için VAPID açık anahtarı ve durum. */
  @Get('push')
  push(@CurrentAuth() auth: AuthContext) {
    return this.messages.pushConfig(auth);
  }

  @Post('push/subscriptions')
  @HttpCode(201)
  subscribe(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(pushSubscriptionSchema)) body: z.output<typeof pushSubscriptionSchema>, @Req() req: AppRequest) {
    // Aşama 14: telefon/bilgisayar ayrımı için tarayıcı bilgisi gövdede yoksa istek başlığından alınır.
    const ua = req.headers['user-agent'];
    return this.messages.subscribe(auth, { ...body, userAgent: body.userAgent ?? (typeof ua === 'string' ? ua.slice(0, 300) : undefined) }, requestMeta(req).ip);
  }

  @Post('push/subscriptions/remove')
  @HttpCode(204)
  async unsubscribe(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(pushUnsubscribeSchema)) body: z.output<typeof pushUnsubscribeSchema>, @Req() req: AppRequest) {
    await this.messages.unsubscribe(auth, body.endpoint, requestMeta(req).ip);
  }
}

/** Oturumsuz: e-postadaki "bu e-postaları almak istemiyorum" ve e-posta servisinin geri bildirimi. */
@Controller('public')
export class PublicEmailController {
  constructor(private readonly messages: MessageService) {}

  @Public()
  @Get('email/unsubscribe/:token')
  unsubscribeInfo(@CurrentTenant() tenant: TenantContext, @Param('token') token: string) {
    return this.messages.unsubscribeInfo(tenant, token);
  }

  @Public()
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  @Post('email/unsubscribe/:token')
  @HttpCode(200)
  unsubscribe(@CurrentTenant() tenant: TenantContext, @Param('token') token: string, @Req() req: AppRequest) {
    return this.messages.unsubscribeEmail(tenant, token, requestMeta(req).ip);
  }

  @Public()
  @Post('email-events/:key')
  @HttpCode(200)
  events(@CurrentTenant() tenant: TenantContext, @Param('key') key: string, @Body() body: unknown) {
    return this.messages.emailEvents(tenant, key, body);
  }
}

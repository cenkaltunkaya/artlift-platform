import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { startDateBackfill } from '../account/start-date-backfill.js';
import { z, type ZodType } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  reportSettingsSchema,
  DEFAULT_REPORT_SETTINGS,
  type ReportSettings,
  DEFAULT_FAULT_SETTINGS,
  faultSettingsSchema,
  type FaultSettings,
  DEFAULT_MAINTENANCE_SETTINGS,
  DEFAULT_WORK_HOURS,
  maintenanceSettingsSchema,
  DEFAULT_STOCK_SETTINGS,
  stockSettingsSchema,
  type StockSettings,
  maskPhone,
  smsLength,
  tenantSettingsSchema,
  toLocale,
  workHoursSchema,
  contractSettingsSchema,
  quoteSettingsSchema,
  DEFAULT_CONTRACT_SETTINGS,
  DEFAULT_QUOTE_SETTINGS,
  type ContractSettings,
  type QuoteSettings,
  type MaintenanceSettings,
  type TenantSettings,
  type WorkHours,
  DEFAULT_WORK_ORDER_SETTINGS,
  workOrderSettingsSchema,
  type WorkOrderSettings,
  DEFAULT_INSPECTION_SETTINGS,
  inspectionSettingsSchema,
  type InspectionSettings,
  accountSettingsSchema,
  DEFAULT_ACCOUNT_SETTINGS,
  type AccountSettings,
  onlinePaymentSettingsSchema,
  DEFAULT_ONLINE_PAYMENT_SETTINGS,
  type OnlinePaymentSettings,
  openingMappingSchema,
  type OpeningMapping,
  staffSettingsSchema,
  DEFAULT_STAFF_SETTINGS,
  type StaffSettings,
} from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { monoLogo } from '../common/logo-mono.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { StorageService } from '../storage/storage.service.js';
import { SMS_PROVIDER, SmsSendError, type SmsProvider } from '../auth/sms/sms.provider.js';
import { tr } from '../messaging/texts.js';
import type { Prisma } from '../generated/prisma/client.js';

export const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const LOGO_MAX_BYTES = 1024 * 1024;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {}

  /**
   * Deneme SMS'i: isteği yapan kişinin kendi numarasına gönderilir. Sağlayıcı reddederse
   * açıklaması (ör. INVALID_SOURCE_ADDRESS) ekrana döner; şifre gibi bilgiler dönmez.
   */
  async smsTest(auth: AuthContext, ip: string) {
    const user = await this.prisma.tx(auth.tenantId, (tx) => tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { phone: true, locale: true } }));
    let result: { ok: true } | { ok: false; status: number | null; detail: string };
    // Teşhis aracı: sağlayıcının cevabı ekranda gösterilsin diye giden kutusunu beklemeden doğrudan gönderilir;
    // sonuç yine mesaj geçmişine yazılır.
    const text = tr(user.locale, 'messageTemplates.sms.SMS_TEST') ?? 'Artlift SMS test';
    let providerId: string | null = null;
    try {
      providerId = (await this.sms.send(user.phone, text))?.id ?? null;
      result = { ok: true };
    } catch (e) {
      new Logger('SMS').error(`Deneme SMS'i gönderilemedi: ${(e as Error).message}`);
      result = e instanceof SmsSendError ? { ok: false, status: e.status, detail: e.detail } : { ok: false, status: null, detail: 'NETWORK_ERROR' };
    }
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const now = new Date();
      await tx.message.create({
        data: {
          tenantId: auth.tenantId,
          channel: 'SMS',
          kind: 'SMS_TEST',
          urgent: true,
          audience: 'SELF',
          recipientUserId: auth.userId,
          to: user.phone,
          locale: user.locale,
          body: text,
          status: result.ok ? 'SENT' : 'FAILED',
          attempts: 1,
          provider: this.sms.name,
          providerMessageId: providerId,
          error: result.ok ? null : `${result.status ?? ''} ${result.detail}`.trim(),
          segments: smsLength(text).segments,
          sentAt: result.ok ? now : null,
          createdById: auth.userId,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.sms_test', entityType: 'tenant', entityId: auth.tenantId, after: result, ip });
    });
    const masked = maskPhone(user.phone);
    return { provider: this.sms.name, phone: masked, ...result };
  }

  async get(tenantId: string): Promise<TenantSettings & { logoFileId: string | null }> {
    const t = await this.prisma.client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const stored = (t.settings ?? {}) as Record<string, unknown>;
    // Kaldırılmış bir dil (ör. 'ar') kayıtta kalmışsa tüm ayarlar düşmesin: Türkçeye çevrilir.
    const defaultLocale = 'defaultLocale' in stored ? toLocale(stored.defaultLocale as string) : undefined;
    const parsed = tenantSettingsSchema.safeParse({ companyName: t.name, ...stored, ...(defaultLocale ? { defaultLocale } : {}) });
    const base = parsed.success ? parsed.data : tenantSettingsSchema.parse({ companyName: t.name });
    return { ...base, logoFileId: t.logoFileId };
  }

  async update(auth: AuthContext, input: z.output<typeof tenantSettingsSchema>, ip: string) {
    const before = await this.get(auth.tenantId);
    const { companyName, ...rest } = input;
    // Diğer ekranların sakladığı anahtarlar (ör. mesai saatleri) korunur.
    // Tek adımda (jsonb birleştirme): aynı anda başka bir ayar bölümünü kaydeden kişinin yazdığı ezilmez.
    await this.prisma.client.$executeRaw`
      UPDATE tenant SET name = ${companyName}, settings = COALESCE(settings, '{}'::jsonb) || ${JSON.stringify(rest)}::jsonb, updated_at = now()
      WHERE id = ${auth.tenantId}::uuid`;
    const after = await this.get(auth.tenantId);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.update', entityType: 'tenant', entityId: auth.tenantId, before, after, ip }),
    );
    return after;
  }

  /**
   * Ayar kaydı birleştirmesi (denetim 24.12.2026, backend-para-16): gelen gövde kayıtlı bölümle birleştirilip doğrulanır;
   * gönderilmeyen alan varsayılana dönmez, kayıtlı değeri korunur (eski sekme, yarım yüklenmiş sayfa, telefon uygulaması
   * eksik gövde gönderse de IBAN, başlangıç tarihi, şart metinleri silinmez). Birleştirme bölümün üst düzey alanlarındadır;
   * gönderilen bir alt nesne/dizi bütünüyle yenisiyle değişir. `key` boşsa genel firma ayarları.
   */
  async merged<S extends ZodType>(tenantId: string, key: string | null, schema: S, raw: unknown): Promise<z.output<S>> {
    const pipe = new ZodPipe(schema);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return pipe.transform(raw) as z.output<S>;
    let current: Record<string, unknown> = {};
    if (key === null) {
      const { logoFileId: _l, ...rest } = await this.get(tenantId);
      current = rest;
    } else {
      const stored = (await this.storedSettings(tenantId))[key];
      // Kayıtlı bölüm bozuksa (şemaya uymuyorsa) taban alınmaz: gelen gövde tek başına doğrulanır.
      if (stored && typeof stored === 'object' && !Array.isArray(stored) && schema.safeParse(stored).success) current = stored as Record<string, unknown>;
    }
    return pipe.transform({ ...current, ...(raw as Record<string, unknown>) }) as z.output<S>;
  }

  private async storedSettings(tenantId: string): Promise<Record<string, unknown>> {
    const t = await this.prisma.client.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { settings: true } });
    return (t.settings ?? {}) as Record<string, unknown>;
  }

  /** Mesai saatleri; kayıtlı değer yoksa veya bozuksa varsayılan (hafta içi 09:00–19:00). */
  async workHours(tenantId: string): Promise<WorkHours> {
    const parsed = workHoursSchema.safeParse((await this.storedSettings(tenantId)).workHours);
    return parsed.success ? parsed.data : DEFAULT_WORK_HOURS;
  }

  async updateWorkHours(auth: AuthContext, input: WorkHours, ip: string) {
    const before = await this.workHours(auth.tenantId);
    await this.writeKey(auth.tenantId, 'workHours', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.work_hours', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.workHours(auth.tenantId);
  }

  /** Bakım ayarları (konum mesafesi, kontrol listesi şablonu). */
  async maintenanceSettings(tenantId: string): Promise<MaintenanceSettings> {
    const parsed = maintenanceSettingsSchema.safeParse((await this.storedSettings(tenantId)).maintenance ?? {});
    return parsed.success ? parsed.data : DEFAULT_MAINTENANCE_SETTINGS;
  }

  async updateMaintenanceSettings(auth: AuthContext, input: MaintenanceSettings, ip: string) {
    const before = await this.maintenanceSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'maintenance', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.maintenance', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.maintenanceSettings(auth.tenantId);
  }

  /** Arıza ayarları (kontrol listesi, mahsur kalmada SMS alacak yetkililer, tekrar süresi). */
  async faultSettings(tenantId: string): Promise<FaultSettings> {
    const parsed = faultSettingsSchema.safeParse((await this.storedSettings(tenantId)).fault ?? {});
    return parsed.success ? parsed.data : DEFAULT_FAULT_SETTINGS;
  }

  async updateFaultSettings(auth: AuthContext, input: FaultSettings, ip: string) {
    const before = await this.faultSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'fault', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.fault', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.faultSettings(auth.tenantId);
  }

  /** Aşama 13: rapor ayarları (arıza hedef süreleri — boşsa renk yok; haftalık özet e-postası). */
  async reportSettings(tenantId: string): Promise<ReportSettings> {
    const parsed = reportSettingsSchema.safeParse((await this.storedSettings(tenantId)).reports ?? {});
    return parsed.success ? parsed.data : DEFAULT_REPORT_SETTINGS;
  }

  async updateReportSettings(auth: AuthContext, input: ReportSettings, ip: string) {
    const before = await this.reportSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'reports', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.reports', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.reportSettings(auth.tenantId);
  }

  /** Stok ayarları (Aşama 6): eksi stoka izin. */
  async stockSettings(tenantId: string): Promise<StockSettings> {
    const parsed = stockSettingsSchema.safeParse((await this.storedSettings(tenantId)).stock ?? {});
    return parsed.success ? parsed.data : DEFAULT_STOCK_SETTINGS;
  }

  /** Stok ayarı firma ayarı (settings.manage) veya stok yönetimi (stock.manage) yetkisiyle değişir. */
  async updateStockSettings(auth: AuthContext, input: StockSettings, ip: string) {
    if (!auth.permissions.has('settings.manage') && !auth.permissions.has('stock.manage')) throw Errors.forbidden();
    const before = await this.stockSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'stock', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.stock', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.stockSettings(auth.tenantId);
  }

  /** Teklif ayarları (Aşama 7): geçerlilik, hatırlatma, varsayılan KDV, tipe göre şartlar metni. */
  async quoteSettings(tenantId: string): Promise<QuoteSettings> {
    const parsed = quoteSettingsSchema.safeParse((await this.storedSettings(tenantId)).quote ?? {});
    return parsed.success ? parsed.data : DEFAULT_QUOTE_SETTINGS;
  }

  /** Sözleşme ayarları (Aşama 7): yenileme uyarısı, varsayılan şartlar. */
  async contractSettings(tenantId: string): Promise<ContractSettings> {
    const parsed = contractSettingsSchema.safeParse((await this.storedSettings(tenantId)).contract ?? {});
    return parsed.success ? parsed.data : DEFAULT_CONTRACT_SETTINGS;
  }

  async updateSection(auth: AuthContext, key: 'quote' | 'contract', input: QuoteSettings | ContractSettings, ip: string) {
    const before = key === 'quote' ? await this.quoteSettings(auth.tenantId) : await this.contractSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, key, input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: `settings.${key}`, entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return key === 'quote' ? this.quoteSettings(auth.tenantId) : this.contractSettings(auth.tenantId);
  }

  /**
   * İş emri ayarları (Aşama 8): adım şablonları, EN 81-20 madde listesi, müşteriye ait işler, son muayene şablonları,
   * garanti süresi. Kayıtlı değer yoksa (veya bozuksa) firmanın başlangıç listeleri.
   */
  async workOrderSettings(tenantId: string): Promise<WorkOrderSettings> {
    const parsed = workOrderSettingsSchema.safeParse((await this.storedSettings(tenantId)).workorder ?? {});
    return parsed.success ? parsed.data : DEFAULT_WORK_ORDER_SETTINGS;
  }

  async updateWorkOrderSettings(auth: AuthContext, input: WorkOrderSettings, ip: string) {
    const before = await this.workOrderSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'workorder', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.workorder', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.workOrderSettings(auth.tenantId);
  }

  /** Denetim ayarları (Aşama 9): hatırlatma eşikleri, müşteri SMS eşiği, kusur giderme ve takip uyarı süreleri, kuruluşlar. */
  async inspectionSettings(tenantId: string): Promise<InspectionSettings> {
    const parsed = inspectionSettingsSchema.safeParse((await this.storedSettings(tenantId)).inspection ?? {});
    return parsed.success ? parsed.data : DEFAULT_INSPECTION_SETTINGS;
  }

  /** Firma ayarı (settings.manage) veya denetim yönetimi (inspection.manage) yetkisiyle değişir. */
  async updateInspectionSettings(auth: AuthContext, input: InspectionSettings, ip: string) {
    if (!auth.permissions.has('settings.manage') && !auth.permissions.has('inspection.manage')) throw Errors.forbidden();
    const before = await this.inspectionSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'inspection', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.inspection', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.inspectionSettings(auth.tenantId);
  }

  /** Cari ayarları (Aşama 10): hizmet kodları, teslim/çek/hatırlatma süreleri, başlangıç tarihi, banka bilgisi. */
  async accountSettings(tenantId: string): Promise<AccountSettings> {
    const parsed = accountSettingsSchema.safeParse((await this.storedSettings(tenantId)).account ?? {});
    return parsed.success ? parsed.data : DEFAULT_ACCOUNT_SETTINGS;
  }

  /**
   * Firma ayarı (settings.manage) veya cari yönetimi (account.manage) yetkisiyle değişir.
   * Başlangıç tarihi koruması (denetim backend-para-07): cari hesaplara ilk hareket yazıldıktan sonra tarihi yalnız firma
   * sahibi değiştirir; tarih silinir ya da geri çekilirse ve bu eski işlere toplu borç yazdıracaksa açık onay
   * (`confirmBackfill`) olmadan kaydedilmez (409 + kaç bakım / toplam tutar / kaç iş emri).
   */
  async updateAccountSettings(auth: AuthContext, input: AccountSettings, ip: string, opts: { confirmBackfill?: boolean } = {}) {
    if (!auth.permissions.has('settings.manage') && !auth.permissions.has('account.manage')) throw Errors.forbidden();
    const before = await this.accountSettings(auth.tenantId);
    let backfill: Awaited<ReturnType<typeof startDateBackfill>> | null = null;
    if (before.startDate !== input.startDate) {
      const hasEntries = await this.prisma.tx(auth.tenantId, (tx) => tx.accountEntry.count({ take: 1 }));
      if (hasEntries && !auth.isOwner) throw new AppError(HttpStatus.FORBIDDEN, 'ACCOUNT_START_DATE_OWNER_ONLY');
      const oldStart = before.startDate;
      if (oldStart && (input.startDate === null || input.startDate < oldStart)) {
        const found = await this.prisma.tx(auth.tenantId, (tx) => startDateBackfill(tx, oldStart, input.startDate));
        if (found.maintenances > 0 || found.workOrders > 0) {
          if (!opts.confirmBackfill) throw new AppError(HttpStatus.CONFLICT, 'ACCOUNT_START_DATE_BACKFILL', { meta: found });
          backfill = found;
        }
      }
    }
    await this.writeKey(auth.tenantId, 'account', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'settings.account',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before,
        after: backfill ? { ...input, backfillConfirmed: backfill } : input,
        ip,
      }),
    );
    return this.accountSettings(auth.tenantId);
  }

  /**
   * Personel ayarları (Aşama 12): izin kademeleri, yaş istisnası, cumartesi sayımı, aynı anda izin sınırı, haftalık
   * çalışma süresi (ofis mesai saatinden ayrı), uyarı eşikleri, harcama türleri. Yasal sayılar mali müşavir teyidine bağlıdır.
   */
  async staffSettings(tenantId: string): Promise<StaffSettings> {
    const parsed = staffSettingsSchema.safeParse((await this.storedSettings(tenantId)).staff ?? {});
    return parsed.success ? parsed.data : DEFAULT_STAFF_SETTINGS;
  }

  /** Firma ayarı (settings.manage) veya personel yönetimi (staff.manage) yetkisiyle değişir. */
  async updateStaffSettings(auth: AuthContext, input: StaffSettings, ip: string) {
    if (!auth.permissions.has('settings.manage') && !auth.permissions.has('staff.manage')) throw Errors.forbidden();
    const before = await this.staffSettings(auth.tenantId);
    await this.writeKey(auth.tenantId, 'staff', input);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.staff', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.staffSettings(auth.tenantId);
  }

  /** Online ödeme açık/kapalı ve mod (deneme/canlı). Anahtarlar burada değil, ortam değişkenindedir. */
  async onlinePaymentSettings(tenantId: string): Promise<OnlinePaymentSettings> {
    const parsed = onlinePaymentSettingsSchema.safeParse((await this.storedSettings(tenantId)).onlinePayment ?? {});
    return parsed.success ? parsed.data : DEFAULT_ONLINE_PAYMENT_SETTINGS;
  }

  async writeOnlinePaymentSettings(tenantId: string, input: OnlinePaymentSettings) {
    await this.writeKey(tenantId, 'onlinePayment', input);
  }

  /** Açılış Fişi yüklemesinde kullanıcının son seçtiği sütun eşlemesi (hatırlanır). */
  async openingMapping(tenantId: string): Promise<OpeningMapping | null> {
    const parsed = openingMappingSchema.safeParse((await this.storedSettings(tenantId)).openingMapping);
    return parsed.success ? parsed.data : null;
  }

  async writeOpeningMapping(tenantId: string, mapping: OpeningMapping) {
    await this.writeKey(tenantId, 'openingMapping', mapping);
  }

  /** urun-21: kurulum kartı durumu. Mesai "kaydedildi" = ayarlarda workHours anahtarı var (varsayılanla çalışılmıyor). */
  async setupState(tenantId: string): Promise<{ dismissed: boolean; workHoursSaved: boolean }> {
    const stored = await this.storedSettings(tenantId);
    const setup = stored.setup as { dismissed?: unknown } | undefined;
    return { dismissed: setup?.dismissed === true, workHoursSaved: stored.workHours !== undefined && stored.workHours !== null };
  }

  async writeSetupDismissed(tenantId: string, dismissed: boolean) {
    await this.writeKey(tenantId, 'setup', { dismissed });
  }

  /** Tek bir ayar anahtarını yazar (diğer ekranların anahtarları korunur). */
  private async writeKey(tenantId: string, key: string, value: unknown) {
    await this.prisma.client.$executeRaw`
      UPDATE tenant SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ${[key]}::text[], ${JSON.stringify(value)}::jsonb, true), updated_at = now()
      WHERE id = ${tenantId}::uuid`;
  }

  /** Logo dosyası (PDF başlığı için). */
  async logoBuffer(tenantId: string): Promise<Buffer | null> {
    const logo = await this.logo(tenantId);
    if (!logo) return null;
    const chunks: Buffer[] = [];
    for await (const c of logo.stream) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  /** Koyu zemin logosu, logo dosyası başına bir kez üretilir (dosya değişmez; yeni logo yeni kimlik alır). */
  private readonly darkLogos = new Map<string, Promise<Buffer | null>>();

  /** Logonun koyu zemin hali (tek renk kırık beyaz, zeminsiz). Üretilemiyorsa null: özgün logo kullanılır. */
  async darkLogo(tenantId: string): Promise<Buffer | null> {
    const t = await this.prisma.client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    if (!t.logoFileId) return null;
    const id = t.logoFileId;
    let made = this.darkLogos.get(id);
    if (!made) {
      made = this.logoBuffer(tenantId).then((buf) => (buf ? monoLogo(buf) : null));
      if (this.darkLogos.size >= 50) this.darkLogos.delete(this.darkLogos.keys().next().value!);
      this.darkLogos.set(id, made);
    }
    try {
      return await made;
    } catch (e) {
      this.darkLogos.delete(id);
      new Logger('Logo').warn(`Koyu zemin logosu üretilemedi: ${(e as Error).message}`);
      return null;
    }
  }

  async uploadLogo(auth: AuthContext, file: { buffer: Buffer; mimetype: string; size: number; originalname: string } | undefined, ip: string) {
    if (!file) throw Errors.badRequest('FILE_REQUIRED');
    const ext = LOGO_TYPES[file.mimetype];
    if (!ext || !this.matchesSignature(file.buffer, file.mimetype)) throw Errors.badRequest('INVALID_FILE_TYPE');
    if (file.size > LOGO_MAX_BYTES) throw Errors.badRequest('FILE_TOO_LARGE');
    const stored = await this.prisma.tx(auth.tenantId, async (tx) => {
      const rec = await tx.storedFile.create({
        data: {
          tenantId: auth.tenantId,
          storageKey: 'pending',
          name: file.originalname.slice(0, 200),
          mime: file.mimetype,
          size: file.size,
          uploadedBy: auth.userId,
        },
      });
      const key = `${auth.tenantId}/branding/${rec.id}.${ext}`;
      await this.storage.put(key, file.buffer);
      await tx.storedFile.update({ where: { id: rec.id }, data: { storageKey: key } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.logo', entityType: 'tenant', entityId: auth.tenantId, after: { fileId: rec.id }, ip });
      return rec;
    });
    await this.prisma.client.tenant.update({ where: { id: auth.tenantId }, data: { logoFileId: stored.id } });
    return this.get(auth.tenantId);
  }

  /** Uzantı/başlık kandırmacasına karşı dosyanın ilk baytları kontrol edilir. */
  private matchesSignature(buf: Buffer, mime: string) {
    if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (mime === 'image/webp') return buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
    return false;
  }

  async logo(tenantId: string) {
    const t = await this.prisma.client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    if (!t.logoFileId) return null;
    const file = await this.prisma.tx(tenantId, (tx) => tx.storedFile.findUnique({ where: { id: t.logoFileId! } }));
    if (!file) return null;
    return { mime: file.mime, stream: this.storage.read(file.storageKey), id: file.id };
  }
}

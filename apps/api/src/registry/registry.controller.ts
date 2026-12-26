import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  contactListSchema,
  convertCustomerSchema,
  createContactSchema,
  updateContactSchema,
  createBuildingSchema, createRescueTrainingSchema,
  createCustomerSchema,
  createElevatorSchema,
  quickElevatorsSchema,
  assignTechnicianSchema,
  staffOptionsSchema,
  labelPrintSchema,
  technicianMatchSchema,
  normalizePhone,
  portalAddSchema,
  registryListSchema,
  updateBuildingSchema,
  updateCustomerSchema,
  updateElevatorSchema,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, CurrentTenant, Public, RequirePermission, requestMeta, ViewAsWrite, type AppRequest, type AuthContext, type TenantContext } from '../common/request.js';
import { PrismaService } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import { CustomersService } from './customers.service.js';
import { CustomerHistoryService } from './customer-history.service.js';
import { ContactsService } from './contacts.service.js';
import { BuildingsService } from './buildings.service.js';
import { RescueTrainingService } from './rescue-training.service.js';
import { BuildingLocationService } from '../field/building-location.service.js';
import { ElevatorsService } from './elevators.service.js';

type ListQuery = z.output<typeof registryListSchema>;
const listPipe = new ZodPipe(registryListSchema);
const duplicateQuery = z.object({
  name: z.string().trim().max(200).optional(),
  taxNumber: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(30).optional(),
  code: z.string().trim().max(40).optional(),
  excludeId: z.uuid().optional(),
});

@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly history: CustomerHistoryService,
    private readonly elevators: ElevatorsService,
  ) {}

  @Get()
  @RequirePermission('customer.read')
  list(@CurrentAuth() auth: AuthContext, @Query(listPipe) q: ListQuery) {
    return this.customers.list(auth, q);
  }

  @Get('duplicates')
  @RequirePermission('customer.read')
  duplicates(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(duplicateQuery)) q: z.output<typeof duplicateQuery>) {
    return this.customers.duplicates(auth, { ...q, phone: q.phone ? (normalizePhone(q.phone) ?? undefined) : undefined });
  }

  /** İş geçmişi (24.12.2026): gruplar kendi okuma iznine bağlı (servis denetler); hiçbir grup izni yoksa 403. */
  @Get(':id/history')
  @RequirePermission('customer.read')
  historyOf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.history.get(auth, id);
  }

  @Get(':id')
  @RequirePermission('customer.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.get(auth, id);
  }

  @Post()
  @RequirePermission('customer.create')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createCustomerSchema)) body: z.output<typeof createCustomerSchema>, @Req() req: AppRequest) {
    return this.customers.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('customer.update')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateCustomerSchema)) body: z.output<typeof updateCustomerSchema>,
    @Req() req: AppRequest,
  ) {
    return this.customers.update(auth, id, body, requestMeta(req).ip);
  }

  /** Yönetim şirketinin yönettiği binalar (bağlı cariler) ve toplam bakiye. */
  @Get(':id/managed')
  @RequirePermission('customer.read')
  managed(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.managed(auth, id);
  }

  /** 26.12.2026: cariye doğrudan asansör ekleme (tek apartmanda bina ayrıca açtırılmaz). */
  @Post(':id/elevators')
  @RequirePermission('elevator.create')
  addElevators(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(quickElevatorsSchema)) body: z.output<typeof quickElevatorsSchema>,
    @Req() req: AppRequest,
  ) {
    return this.elevators.quickAdd(auth, id, body, requestMeta(req).ip);
  }

  /** Aday cari → müşteri. */
  @Post(':id/convert')
  @RequirePermission('customer.update')
  convert(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(convertCustomerSchema)) body: z.output<typeof convertCustomerSchema>, @Req() req: AppRequest) {
    return this.customers.convert(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('customer.archive')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.customers.archive(auth, id, requestMeta(req).ip);
  }

  @Post(':id/deactivate')
  @RequirePermission('customer.archive')
  deactivate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.customers.setActive(auth, id, false, requestMeta(req).ip);
  }

  @Post(':id/reactivate')
  @RequirePermission('customer.archive')
  reactivate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.customers.setActive(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('customer.archive')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.customers.restore(auth, id, requestMeta(req).ip);
  }
}

@Controller('buildings')
export class BuildingsController {
  constructor(
    private readonly buildings: BuildingsService,
    private readonly buildingLocation: BuildingLocationService,
    private readonly rescueTrainings: RescueTrainingService,
  ) {}

  /** 24.12.2026 denetim (urun-17): kurtarma eğitimi kayıtları (okuma: bina kapsamı; yazma: building.update). */
  @Get(':id/rescue-trainings')
  @RequirePermission('building.read')
  rescueTrainingList(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.rescueTrainings.list(auth, id);
  }

  @Post(':id/rescue-trainings')
  @RequirePermission('building.update')
  rescueTrainingCreate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(createRescueTrainingSchema)) body: z.output<typeof createRescueTrainingSchema>,
    @Req() req: AppRequest,
  ) {
    return this.rescueTrainings.create(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/rescue-trainings/:trainingId/delete')
  @RequirePermission('building.update')
  rescueTrainingDelete(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('trainingId', ParseUUIDPipe) trainingId: string, @Req() req: AppRequest) {
    return this.rescueTrainings.remove(auth, id, trainingId, requestMeta(req).ip);
  }

  @Get()
  @RequirePermission('building.read')
  list(@CurrentAuth() auth: AuthContext, @Query(listPipe) q: ListQuery) {
    return this.buildings.list(auth, q);
  }

  @Get('regions')
  @RequirePermission('building.read')
  regions(@CurrentAuth() auth: AuthContext) {
    return this.buildings.regions(auth);
  }

  @Get(':id')
  @RequirePermission('building.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.buildings.get(auth, id);
  }

  @Post()
  @RequirePermission('building.create')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createBuildingSchema)) body: z.output<typeof createBuildingSchema>, @Req() req: AppRequest) {
    return this.buildings.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('building.update')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateBuildingSchema)) body: z.output<typeof updateBuildingSchema>,
    @Req() req: AppRequest,
  ) {
    return this.buildings.update(auth, id, body, requestMeta(req).ip);
  }

  /** 19.12.2026: "Konumu sıfırla" — bir sonraki saha işleminde ilk konum penceresi yine çıkar. */
  @Post(':id/location/reset')
  @RequirePermission('building.update')
  resetLocation(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.buildingLocation.reset(auth, id, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('building.archive')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.buildings.archive(auth, id, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('building.archive')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.buildings.restore(auth, id, requestMeta(req).ip);
  }
}

@Controller('elevators')
export class ElevatorsController {
  constructor(private readonly elevators: ElevatorsService) {}

  @Get()
  @RequirePermission('elevator.read')
  list(@CurrentAuth() auth: AuthContext, @Query(listPipe) q: ListQuery) {
    return this.elevators.list(auth, q);
  }

  @Get('duplicates')
  @RequirePermission('elevator.read')
  duplicates(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(z.object({ identityNo: z.string().trim().min(1).max(40), excludeId: z.uuid().optional() }))) q: { identityNo: string; excludeId?: string }) {
    return this.elevators.duplicates(auth, q.identityNo, q.excludeId);
  }

  @Get('staff-options')
  @RequirePermission('elevator.read')
  staffOptions(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(staffOptionsSchema)) q: z.output<typeof staffOptionsSchema>) {
    return this.elevators.staffOptions(auth, q);
  }

  @Post('assign-technician')
  @RequirePermission('elevator.assign_technician')
  assignTechnician(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(assignTechnicianSchema)) body: z.output<typeof assignTechnicianSchema>, @Req() req: AppRequest) {
    return this.elevators.assignTechnician(auth, body, requestMeta(req).ip);
  }

  @Get('imported-technicians')
  @RequirePermission('elevator.assign_technician')
  importedTechnicians(@CurrentAuth() auth: AuthContext) {
    return this.elevators.importedTechnicians(auth);
  }

  @Post('match-technician')
  @RequirePermission('elevator.assign_technician')
  matchTechnician(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(technicianMatchSchema)) body: z.output<typeof technicianMatchSchema>, @Req() req: AppRequest) {
    return this.elevators.matchTechnician(auth, body, requestMeta(req).ip);
  }

  @Get('by-code/:code')
  @RequirePermission('elevator.read')
  byCode(@CurrentAuth() auth: AuthContext, @Param('code') code: string) {
    return this.elevators.findByCode(auth, code);
  }

  @Post('labels')
  // Yalnız okur (seçili asansörlerin etiket bilgisi); "Kullanıcı gözüyle bak" kipinde de açılır.
  @ViewAsWrite()
  @RequirePermission('elevator.print_label')
  labels(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(labelPrintSchema)) body: z.output<typeof labelPrintSchema>) {
    return this.elevators.labels(auth, body.ids);
  }

  @Get(':id')
  @RequirePermission('elevator.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.elevators.get(auth, id);
  }

  /** Denetim 24.12.2026 (urun-19): asansöre takılmış, garantisi süren parçalar. */
  @Get(':id/part-warranties')
  @RequirePermission('elevator.read')
  partWarranties(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.elevators.partWarranties(auth, id);
  }

  @Post()
  @RequirePermission('elevator.create')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createElevatorSchema)) body: z.output<typeof createElevatorSchema>, @Req() req: AppRequest) {
    return this.elevators.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('elevator.update')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateElevatorSchema)) body: z.output<typeof updateElevatorSchema>,
    @Req() req: AppRequest,
  ) {
    return this.elevators.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('elevator.archive')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.elevators.archive(auth, id, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('elevator.archive')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.elevators.restore(auth, id, requestMeta(req).ip);
  }
}

/**
 * QR etiketi okutulduğunda oturumu olmayan kişiye gösterilen sayfa için.
 * Yalnızca kodun bu firmaya ait olduğu ve firmanın iletişim bilgisi döner; bina/müşteri bilgisi dönmez.
 */
@Controller('public/elevators')
export class PublicElevatorController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get(':code')
  async get(@CurrentTenant() tenant: TenantContext, @Param('code') code: string) {
    if (!/^AL-\d{5,}$/i.test(code)) throw Errors.notFound();
    const exists = await this.prisma.tx(tenant.id, (tx) => tx.elevator.count({ where: { code: code.toUpperCase(), archivedAt: null } }));
    if (!exists) throw Errors.notFound();
    const t = await this.prisma.client.tenant.findUnique({ where: { id: tenant.id }, select: { name: true, settings: true } });
    const s = (t?.settings ?? {}) as { companyName?: string; phone?: string };
    return { code: code.toUpperCase(), companyName: s.companyName || t?.name || '', phone: s.phone || null };
  }
}

/** Kişi rehberi (20.12.2026). Görme contact.read, ekleme/düzenleme/arşiv contact.manage. */
@Controller('contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get()
  @RequirePermission('contact.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(contactListSchema)) q: z.output<typeof contactListSchema>) {
    return this.contacts.list(auth, q);
  }

  @Get(':id')
  @RequirePermission('contact.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.get(auth, id);
  }

  @Post()
  @RequirePermission('contact.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createContactSchema)) body: z.output<typeof createContactSchema>, @Req() req: AppRequest) {
    return this.contacts.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('contact.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateContactSchema)) body: z.output<typeof updateContactSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contacts.update(auth, id, body, requestMeta(req).ip);
  }

  /** Rehber kişisini portala ekle (20.12.2026): portal yönetimi yetkisi ister. */
  @Post(':id/portal')
  @RequirePermission('contact.read', 'portal.manage')
  addToPortal(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(portalAddSchema)) body: z.output<typeof portalAddSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contacts.addToPortal(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('contact.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.contacts.setArchived(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('contact.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.contacts.setArchived(auth, id, false, requestMeta(req).ip);
  }
}

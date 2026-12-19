import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  addContractElevatorSchema,
  contractListSchema,
  contractPriceChangeSchema,
  createContractSchema,
  liftdeskGenerateSchema,
  removeContractElevatorSchema,
  renewalQuoteSchema,
  terminateContractSchema,
  uncoveredElevatorsSchema,
  updateContractSchema,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { QuoteService } from '../quotes/quote.service.js';
import { ContractService } from './contract.service.js';

@Controller('contracts')
export class ContractController {
  constructor(
    private readonly contracts: ContractService,
    private readonly quotes: QuoteService,
  ) {}

  @Get()
  @RequirePermission('contract.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(contractListSchema)) q: z.output<typeof contractListSchema>) {
    return this.contracts.list(auth, q);
  }

  /** Sözleşmesiz / sözleşmesi bitmiş aktif asansörler. */
  @Get('uncovered-elevators')
  @RequirePermission('contract.read')
  uncovered(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(uncoveredElevatorsSchema)) q: z.output<typeof uncoveredElevatorsSchema>) {
    return this.contracts.uncovered(auth, q);
  }

  /** Bitişi yaklaşanlar listesinden toplu yenileme teklifi (artış yüzdesiyle). */
  @Post('renewal-quotes')
  @RequirePermission('contract.manage', 'quote.create')
  renewal(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(renewalQuoteSchema)) body: z.output<typeof renewalQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.renewalQuotes(auth, body.contractIds, body.increasePercent, requestMeta(req).ip);
  }

  /**
   * Liftdesk aktarımındaki tarih/ücretlerden sözleşme üretimi (Hata avı H3, 19.12.2026): önce ön izleme (kaç sözleşme,
   * hangi cariler, tutarlar), sonra onay. Toplu ve geri alınamaz olduğu için veri aktarımı izni (customer.import,
   * hazır rollerde yalnız yetkili) de gerekir; ofis çalıştıramaz.
   */
  @Get('generate-liftdesk/preview')
  @RequirePermission('contract.manage', 'customer.import')
  previewLiftdesk(@CurrentAuth() auth: AuthContext) {
    return this.contracts.previewLiftdesk(auth);
  }

  @Post('generate-liftdesk')
  @RequirePermission('contract.manage', 'customer.import')
  generate(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(liftdeskGenerateSchema)) body: z.output<typeof liftdeskGenerateSchema>, @Req() req: AppRequest) {
    return this.contracts.generateFromLiftdesk(auth, body.token, requestMeta(req).ip);
  }

  @Get(':id')
  @RequirePermission('contract.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contracts.get(auth, id);
  }

  @Post()
  @RequirePermission('contract.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createContractSchema)) body: z.output<typeof createContractSchema>, @Req() req: AppRequest) {
    return this.contracts.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('contract.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateContractSchema)) body: z.output<typeof updateContractSchema>, @Req() req: AppRequest) {
    return this.contracts.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/activate')
  @RequirePermission('contract.manage')
  activate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.contracts.activate(auth, id, requestMeta(req).ip);
  }

  @Post(':id/elevators')
  @RequirePermission('contract.manage')
  addElevator(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(addContractElevatorSchema)) body: z.output<typeof addContractElevatorSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contracts.addElevator(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/elevators/:ceId/remove')
  @RequirePermission('contract.manage')
  removeElevator(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ceId', ParseUUIDPipe) ceId: string,
    @Body(new ZodPipe(removeContractElevatorSchema)) body: z.output<typeof removeContractElevatorSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contracts.removeElevator(auth, id, ceId, body.date, requestMeta(req).ip);
  }

  @Post(':id/prices')
  @RequirePermission('contract.manage')
  prices(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(contractPriceChangeSchema)) body: z.output<typeof contractPriceChangeSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contracts.changePrices(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/terminate')
  @RequirePermission('contract.manage')
  terminate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(terminateContractSchema)) body: z.output<typeof terminateContractSchema>,
    @Req() req: AppRequest,
  ) {
    return this.contracts.terminate(auth, id, body, requestMeta(req).ip);
  }
}

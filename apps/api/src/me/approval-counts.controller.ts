import { Controller, Get } from '@nestjs/common';
import { accountDeletionListSchema, fieldUnprocessedListSchema, inspectionListSchema, partRequestListSchema } from '@artlift/shared';
import { FieldChargeService } from '../account/field-charge.service.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { ContractService } from '../contracts/contract.service.js';
import { PartRequestService } from '../faults/part-request.service.js';
import { FieldUnprocessedService } from '../field/unprocessed.service.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { PortalService } from '../portal/portal.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { StaffService } from '../staff/staff.service.js';
import { AccountDeletionService } from './account-deletion.service.js';

/** Yetkisi olmayan kaynak 0 değil `null` döner (sayı sızmaz). */
export interface ApprovalCounts {
  staff: number | null;
  parts: number | null;
  quotes: number | null;
  portal: number | null;
  inspections: number | null;
  unprocessed: number | null;
  deletion: number | null;
  fieldCharges: number | null;
  contractPrice: number | null;
}

/**
 * Denetim 24.12.2026 (mimari-10): Onaylar rozetinin sayıları tek istekte. Açık her panel dakikada 9 ayrı liste
 * istiyordu. Sayılar Onaylar sayfasındaki listelerin KENDİ hizmetlerinden gelir (rozet ile sayfa ayrışamaz); her kaynak
 * yalnız kişinin izni varsa sorulur, hizmetler firma ve kapsam süzgecini uygular. Yalnız sayı döner; ad, tutar yok.
 * Kaynaklar art arda sorulur: arka plan isteği veritabanı bağlantılarını aynı anda doldurmasın.
 */
@Controller('me/approval-counts')
export class ApprovalCountsController {
  constructor(
    private readonly staff: StaffService,
    private readonly parts: PartRequestService,
    private readonly quotes: QuoteService,
    private readonly portal: PortalService,
    private readonly inspections: InspectionService,
    private readonly unprocessed: FieldUnprocessedService,
    private readonly deletion: AccountDeletionService,
    private readonly fieldCharges: FieldChargeService,
    private readonly contracts: ContractService,
  ) {}

  @Get()
  async counts(@CurrentAuth() auth: AuthContext): Promise<ApprovalCounts> {
    assertCompanyUser(auth);
    const when = async (perms: string[], count: () => Promise<number>) => (perms.some((p) => auth.permissions.has(p)) ? count() : null);
    return {
      staff: await when(['leave.approve', 'advance.manage', 'expense.approve', 'attendance.manage'], async () => {
        const s = await this.staff.approvals(auth);
        return s.leaves.length + s.advances.length + s.expenses.length + s.estimatedCheckOuts.length;
      }),
      parts: await when(['quote.create'], async () => (await this.parts.list(auth, partRequestListSchema.parse({ view: 'all', status: 'AWAITING_PRICE', limit: 1 }))).counts.AWAITING_PRICE ?? 0),
      quotes: await when(['quote.read'], async () => (await this.quotes.notStarted(auth)).count),
      portal: await when(['portal.manage'], async () => (await this.portal.customerUsers(auth, { status: 'PENDING' })).length),
      inspections: await when(['inspection.manage'], async () => (await this.inspections.list(auth, inspectionListSchema.parse({ status: 'PENDING_APPROVAL', limit: 1 }))).counts.pendingApproval),
      unprocessed: await when(['field.unprocessed'], async () => (await this.unprocessed.list(auth, fieldUnprocessedListSchema.parse({ status: 'OPEN', limit: 1 }))).openCount ?? 0),
      deletion: await when(['user.archive'], async () => (await this.deletion.list(auth, accountDeletionListSchema.parse({ status: 'OPEN' }))).length),
      // Uç `account.read` / `contract.read` ister; Onaylar kutusu yalnız karar verebilene (manage) gösterir. İkisi de aranır.
      fieldCharges: auth.permissions.has('account.read') ? await when(['account.manage'], async () => (await this.fieldCharges.list(auth, 'PENDING')).count) : null,
      contractPrice: auth.permissions.has('contract.read') ? await when(['contract.manage'], async () => (await this.contracts.priceReview(auth)).count) : null,
    };
  }
}

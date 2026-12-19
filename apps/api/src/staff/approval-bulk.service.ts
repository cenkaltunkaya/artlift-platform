import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import type { approvalBulkSchema, ApprovalBulkKind, ApprovalBulkResult } from '@artlift/shared';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { assertCompanyUser } from './common.js';
import { LeaveService } from './leave.service.js';
import { StaffAccountService } from './staff-account.service.js';
import { ExpenseService } from './expense.service.js';
import { AttendanceService } from './attendance.service.js';

/** Her onay türünün izni (tekil onay uçlarındaki dekoratörle aynı). */
const PERMISSION: Record<ApprovalBulkKind, string> = {
  leave: 'leave.approve',
  advance: 'advance.manage',
  expense: 'expense.approve',
  attendance: 'attendance.manage',
};

/**
 * Onaylar: satırdan ve toplu onay (19.12.2026, ofisin günlük hızı). Yeni kural yazılmaz; her kalem mevcut servis
 * metoduyla kendi işleminde onaylanır (kendi talebi engeli, durum denetimi, bildirim ve işlem geçmişi orada).
 * Bir kalemin hatası diğerlerini geri almaz; sonuç kalem kalem döner.
 */
@Injectable()
export class ApprovalBulkService {
  private readonly log = new Logger(ApprovalBulkService.name);

  constructor(
    private readonly leave: LeaveService,
    private readonly advances: StaffAccountService,
    private readonly expenses: ExpenseService,
    private readonly attendance: AttendanceService,
  ) {}

  async approve(auth: AuthContext, input: z.output<typeof approvalBulkSchema>, ip: string): Promise<ApprovalBulkResult> {
    assertCompanyUser(auth);
    if (!Object.values(PERMISSION).some((p) => auth.permissions.has(p))) throw Errors.forbidden();
    const seen = new Set<string>();
    const items = input.items.filter((i) => !seen.has(`${i.kind}:${i.id}`) && seen.add(`${i.kind}:${i.id}`));
    const results: ApprovalBulkResult['results'] = [];
    for (const item of items) {
      if (!auth.permissions.has(PERMISSION[item.kind])) {
        results.push({ ...item, ok: false, code: 'FORBIDDEN' });
        continue;
      }
      try {
        await this.one(auth, item.kind, item.id, ip);
        results.push({ ...item, ok: true });
      } catch (e) {
        if (e instanceof AppError) {
          const body = e.getResponse() as { meta?: Record<string, unknown> };
          results.push({ ...item, ok: false, code: e.code, ...(body.meta ? { meta: body.meta } : {}) });
        } else {
          this.log.error(`Toplu onay kalemi başarısız (${item.kind} ${item.id})`, e instanceof Error ? e.stack : String(e));
          results.push({ ...item, ok: false, code: 'INTERNAL' });
        }
      }
    }
    const approved = results.filter((r) => r.ok).length;
    const skippedOwn = results.filter((r) => r.code === 'SELF_APPROVAL_FORBIDDEN').length;
    return { results, approved, skippedOwn, skipped: results.length - approved - skippedOwn };
  }

  private one(auth: AuthContext, kind: ApprovalBulkKind, id: string, ip: string): Promise<unknown> {
    switch (kind) {
      case 'leave':
        return this.leave.approve(auth, id, { note: '', onCall: [] }, ip, { strict: true });
      case 'advance':
        return this.advances.approve(auth, id, { note: '' }, ip);
      case 'expense':
        return this.expenses.approve(auth, id, '', ip);
      case 'attendance':
        return this.attendance.approve(auth, id, ip);
    }
  }
}

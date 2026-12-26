import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { z } from 'zod';
import { canBeImportant, IMPORTANT_KIND_PERMISSION, IMPORTANT_KINDS, IMPORTANT_MAX, importantMarkSchema, type ImportantKind } from '@artlift/shared';
import { AppError, Errors } from '../common/errors.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { assertCompanyUser } from '../staff/common.js';

/** Yıldızlı kaydın ana sayfadaki satırı. Tutar, maliyet, telefon taşımaz. */
type Row = { recordId: string; number: string; title: string; detail: string; status: string };

const canSee = (a: AuthContext, kind: ImportantKind) => a.permissions.has(IMPORTANT_KIND_PERMISSION[kind]);

/**
 * "Önemli işler" (26.12.2026 Cenk: "teklife, siparişe, yedek parçaya bir yıldız koyayım, burada listelensin"). Yıldız firma
 * genelidir: kaydı görebilen herkes koyar, kaldırır ve görür; göremeyen kişiye satır hiç gelmez. Kapanan (giderilen,
 * iptal, reddedilen, teslim edilen) ya da silinen kayıt listeden kendiliğinden düşer. Yıldız kaydın kendisini
 * değiştirmediğinden işlem geçmişine yazılmaz; koyan kişi ve zamanı işarette durur.
 */
@Controller('important')
export class ImportantController {
  constructor(private readonly prisma: PrismaService) {}

  /** Kayıtların açık olanları, işaretteki kimliğe göre. Yenilenen teklifte (revizyon) yıldız yeni revizyona geçer. */
  private async resolve(tx: Tx, kind: ImportantKind, ids: string[]): Promise<Map<string, Row>> {
    const out = new Map<string, Row>();
    const add = (id: string, r: Row) => canBeImportant(kind, r.status) && out.set(id, r);
    if (!ids.length) return out;
    const where = { id: { in: ids } };
    const place = { name: true, building: { select: { name: true } } } as const;
    if (kind === 'fault') {
      const rows = await tx.fault.findMany({ where: { ...where, deletedAt: null }, select: { id: true, number: true, status: true, description: true, elevator: { select: place } } });
      for (const r of rows) add(r.id, { recordId: r.id, number: r.number, title: `${r.elevator.building.name} – ${r.elevator.name}`, detail: r.description, status: r.status });
    } else if (kind === 'quote') {
      const select = { id: true, number: true, status: true, title: true, customer: { select: { name: true } } } as const;
      const rows = await tx.quote.findMany({ where: { ...where, deletedAt: null }, select });
      const old = rows.filter((r) => r.status === 'SUPERSEDED').map((r) => r.number);
      const live = old.length ? await tx.quote.findMany({ where: { number: { in: old }, status: { not: 'SUPERSEDED' }, deletedAt: null }, select }) : [];
      for (const r of rows) {
        const q = r.status === 'SUPERSEDED' ? live.find((x) => x.number === r.number) : r;
        if (q) add(r.id, { recordId: q.id, number: q.number, title: q.customer.name, detail: q.title, status: q.status });
      }
    } else if (kind === 'part_request') {
      const rows = await tx.faultPartRequest.findMany({ where: { ...where, deletedAt: null }, select: { id: true, status: true, note: true, fault: { select: { number: true, elevator: { select: place } } } } });
      for (const r of rows) add(r.id, { recordId: r.id, number: r.fault.number, title: `${r.fault.elevator.building.name} – ${r.fault.elevator.name}`, detail: r.note, status: r.status });
    } else if (kind === 'work_order') {
      const rows = await tx.workOrder.findMany({ where: { ...where, deletedAt: null }, select: { id: true, number: true, status: true, title: true, customer: { select: { name: true } } } });
      for (const r of rows) add(r.id, { recordId: r.id, number: r.number, title: r.customer.name, detail: r.title, status: r.status });
    } else {
      const rows = await tx.contract.findMany({ where, select: { id: true, number: true, status: true, customer: { select: { name: true } } } });
      for (const r of rows) add(r.id, { recordId: r.id, number: r.number, title: r.customer.name, detail: '', status: r.status });
    }
    return out;
  }

  private async rows(tx: Tx, a: AuthContext) {
    const kinds = IMPORTANT_KINDS.filter((k) => canSee(a, k));
    const marks = await tx.importantMark.findMany({ where: { kind: { in: [...kinds] }, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const found = new Map<string, Row>();
    for (const k of kinds) for (const [id, r] of await this.resolve(tx, k, marks.filter((m) => m.kind === k).map((m) => m.recordId))) found.set(`${k}:${id}`, r);
    return marks.flatMap((m) => {
      const r = found.get(`${m.kind}:${m.recordId}`);
      return r ? [{ id: m.id, kind: m.kind as ImportantKind, createdAt: m.createdAt, ...r }] : [];
    });
  }

  @Get()
  list(@CurrentAuth() a: AuthContext) {
    assertCompanyUser(a);
    return this.prisma.tx(a.tenantId, (tx) => this.rows(tx, a));
  }

  @Post()
  @HttpCode(200)
  mark(@CurrentAuth() a: AuthContext, @Body(new ZodPipe(importantMarkSchema)) body: z.output<typeof importantMarkSchema>) {
    assertCompanyUser(a);
    if (!canSee(a, body.kind)) throw Errors.forbidden();
    return this.prisma.tx(a.tenantId, async (tx) => {
      // Kapanmış ya da görülemeyen kayda yıldız konmaz.
      if (!(await this.resolve(tx, body.kind, [body.recordId])).size) throw Errors.notFound();
      const now = await this.rows(tx, a);
      if (now.some((m) => m.kind === body.kind && m.recordId === body.recordId)) return now;
      if (now.length >= IMPORTANT_MAX) throw new AppError(HttpStatus.CONFLICT, 'IMPORTANT_LIMIT', { meta: { max: IMPORTANT_MAX } });
      // Aynı anda iki kişi yıldızlarsa tek işaret kalır.
      await tx.importantMark.createMany({ data: [{ tenantId: a.tenantId, kind: body.kind, recordId: body.recordId, createdById: a.userId }], skipDuplicates: true });
      return this.rows(tx, a);
    });
  }

  @Post(':id/remove')
  @HttpCode(200)
  remove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(a);
    return this.prisma.tx(a.tenantId, async (tx) => {
      const m = await tx.importantMark.findFirst({ where: { id, deletedAt: null } });
      if (!m || !canSee(a, m.kind as ImportantKind)) throw Errors.notFound();
      await tx.importantMark.update({ where: { id }, data: { deletedAt: new Date() } });
      return this.rows(tx, a);
    });
  }
}

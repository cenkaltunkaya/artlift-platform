import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  ONCALL_ASSIGNED_MANY_NOTIFICATION,
  ONCALL_ASSIGNED_NOTIFICATION,
  ONCALL_REMOVED_NOTIFICATION,
  addDays,
  isMonday,
  isWorkingTime,
  onCallRotationSchema,
  onCallWeekAt,
  setOnCallWeekSchema,
  weekStartOf,
  localParts,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { notifyUsers } from '../messaging/outbox.js';

type SetInput = z.output<typeof setOnCallWeekSchema>;
type RotationInput = z.output<typeof onCallRotationSchema>;

/** Nöbet tutabilecek kişiler: firmanın aktif, şirket tarafı personeli. */
export const staffWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  archivedAt: null,
  roleAssignments: { some: { role: { side: 'COMPANY', archivedAt: null } } },
};

/**
 * Saha personeli (dağıtım panosu ve takvimin teknisyen listesi): rolünde arıza üstlenme ya da bakım yapma izni olan
 * aktif personel ∪ verilen kişiler (o işlerin sahibi olan başka personel).
 */
export const fieldStaffWhere = (extraIds: string[] = []): Prisma.UserWhereInput => ({
  ...staffWhere,
  OR: [{ roleAssignments: { some: { role: { archivedAt: null, permissions: { some: { permission: { in: ['fault.claim', 'maintenance.perform'] } } } } } } }, { id: { in: [...new Set(extraIds)] } }],
});

const userSelect = { id: true, firstName: true, lastName: true, phone: true } as const;
/** Nöbet satırındaki kişi + hâlâ nöbet tutabilir mi (pasif / arşivli değil). */
const dutySelect = { ...userSelect, status: true, archivedAt: true } as const;
type DutyUser = { id: string; firstName: string; lastName: string; phone: string; status: string; archivedAt: Date | null };
const isInactive = (u: { status: string; archivedAt: Date | null }) => u.status !== 'ACTIVE' || u.archivedAt !== null;
/** Takvim görünümü: pasif kişi gizlenmez, `inactive: true` ile işaretlenir (ofis görüp haftayı değiştirir). */
const dutyView = (u: DutyUser | null) => {
  if (!u) return null;
  const { status: _s, archivedAt: _a, ...rest } = u;
  return isInactive(u) ? { ...rest, inactive: true } : rest;
};
const toDb = (d: string) => new Date(`${d}T00:00:00Z`);
const fromDb = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class OnCallService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Haftalık liste; kaydı olmayan haftalar boş satır olarak döner. */
  async list(auth: AuthContext, q: { from?: string; weeks: number }, now = new Date()) {
    const current = onCallWeekAt(now, await this.settings.workHours(auth.tenantId));
    const from = q.from ?? addDays(current, -14);
    const to = addDays(from, 7 * (q.weeks - 1));
    const rows = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.onCallWeek.findMany({ where: { weekStart: { gte: toDb(from), lte: toDb(to) } }, include: { user: { select: dutySelect } } }),
    );
    const byWeek = new Map(rows.map((r) => [fromDb(r.weekStart), r]));
    const weeks = Array.from({ length: q.weeks }, (_, i) => {
      const weekStart = addDays(from, 7 * i);
      const r = byWeek.get(weekStart);
      return { weekStart, weekEnd: addDays(weekStart, 6), user: dutyView(r?.user ?? null), note: r?.note ?? '', version: r?.version ?? null };
    });
    return { current, weeks };
  }

  /**
   * Şu an mesai içinde mi, değilse nöbetçi kim? (Arıza yönlendirmesi bunu kullanır.)
   * Denetim 24.12.2026 (backend-saha-03): pasif ya da arşivlenmiş kişi nöbetçi SAYILMAZ. Nöbet haftası üzerinde
   * kalmış olsa bile `user: null` döner ("nöbetçi yok" kuralı işler: arıza havuza, SMS yetkililere);
   * `inactiveUser: true` ekranda "nöbet pasif personelde kalmış" uyarısı içindir.
   */
  async now(auth: AuthContext, now = new Date()) {
    const cfg = await this.settings.workHours(auth.tenantId);
    const weekStart = onCallWeekAt(now, cfg);
    const row = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.onCallWeek.findUnique({ where: { tenantId_weekStart: { tenantId: auth.tenantId, weekStart: toDb(weekStart) } }, include: { user: { select: dutySelect } } }),
    );
    const localDate = localParts(now).date;
    const inactiveUser = row?.user ? isInactive(row.user) : false;
    const user = row?.user && !inactiveUser ? dutyView(row.user) : null;
    // Aşama 12: onaylı izindeki nöbetçiye iş gönderilmez; arıza yönlendirmesi onLeave=true ise nöbetçi yok sayar.
    const onLeave = user ? await this.onLeaveIds(auth.tenantId, localDate).then((s) => s.has(user.id)) : false;
    return { inWorkHours: isWorkingTime(now, cfg), localDate, weekStart, user, onLeave, inactiveUser };
  }

  /** Belirli günde (Türkiye saati) onaylı izinde olan personel. */
  async onLeaveIds(tenantId: string, date: string, tx?: Tx): Promise<Set<string>> {
    const run = (t: Tx) =>
      t.leaveRequest.findMany({ where: { status: 'APPROVED', startDate: { lte: toDb(date) }, endDate: { gte: toDb(date) } }, select: { userId: true } });
    const rows = tx ? await run(tx) : await this.prisma.tx(tenantId, run);
    return new Set(rows.map((r) => r.userId));
  }

  /** Nöbet/atama listesindeki personel; bugün izinde olanlar `onLeave: true` ile işaretlenir. */
  async staff(auth: AuthContext, now = new Date()) {
    const date = localParts(now).date;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const users = await tx.user.findMany({ where: staffWhere, select: userSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
      const away = await this.onLeaveIds(auth.tenantId, date, tx);
      return users.map((u) => ({ ...u, onLeave: away.has(u.id) }));
    });
  }

  /** Tek haftayı atar veya boşaltır (izin, takas). */
  async setWeek(auth: AuthContext, weekStart: string, input: SetInput, ip: string) {
    if (!isMonday(weekStart)) throw Errors.badRequest('NOT_MONDAY');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.userId) await this.assertStaff(tx, [input.userId]);
      const key = { tenantId_weekStart: { tenantId: auth.tenantId, weekStart: toDb(weekStart) } };
      const before = await tx.onCallWeek.findUnique({ where: key });
      const after = before
        ? await tx.onCallWeek.update({ where: { id: before.id }, data: { userId: input.userId, note: input.note, version: { increment: 1 } }, include: { user: { select: userSelect } } })
        : await tx.onCallWeek.create({ data: { tenantId: auth.tenantId, weekStart: toDb(weekStart), userId: input.userId, note: input.note }, include: { user: { select: userSelect } } });
      // Denetim 24.12.2026 (backend-saha-13): nöbet verilen / nöbeti alınan kişiye uygulama bildirimi. Geçmiş haftalar
      // ve işlemi yapanın kendisi hariç; SMS yok.
      if ((before?.userId ?? null) !== after.userId && addDays(weekStart, 6) >= localParts(new Date()).date) {
        const data = { weekStart, weekEnd: addDays(weekStart, 6) };
        if (after.userId && after.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [after.userId], ONCALL_ASSIGNED_NOTIFICATION, data);
        if (before?.userId && before.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [before.userId], ONCALL_REMOVED_NOTIFICATION, data);
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'oncall.update',
        entityType: 'on_call_week',
        entityId: after.id,
        before: before ? { weekStart, userId: before.userId, note: before.note } : null,
        after: { weekStart, userId: after.userId, note: after.note },
        ip,
      });
      return { weekStart, weekEnd: addDays(weekStart, 6), user: after.user, note: after.note, version: after.version };
    });
  }

  /** Sıralı listeyle haftaları dönüşümlü doldurur. overwrite=false ise dolu haftalara dokunmaz. */
  async rotate(auth: AuthContext, input: RotationInput, ip: string) {
    const start = weekStartOf(input.startWeek);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertStaff(tx, input.userIds);
      const weeks = Array.from({ length: input.weeks }, (_, i) => addDays(start, 7 * i));
      const existing = await tx.onCallWeek.findMany({ where: { weekStart: { in: weeks.map(toDb) } } });
      const byWeek = new Map(existing.map((r) => [fromDb(r.weekStart), r]));
      let created = 0;
      let updated = 0;
      let skipped = 0;
      const plan: { weekStart: string; userId: string }[] = [];
      const today = localParts(new Date()).date;
      const gained = new Map<string, string[]>();
      const lost = new Map<string, string[]>();
      const push = (m: Map<string, string[]>, userId: string, w: string) => m.set(userId, [...(m.get(userId) ?? []), w]);
      for (const [i, weekStart] of weeks.entries()) {
        const userId = input.userIds[i % input.userIds.length]!;
        const row = byWeek.get(weekStart);
        if (row?.userId && !input.overwrite) {
          skipped++;
          continue;
        }
        plan.push({ weekStart, userId });
        if (row?.userId !== userId && addDays(weekStart, 6) >= today) {
          push(gained, userId, weekStart);
          if (row?.userId) push(lost, row.userId, weekStart);
        }
        if (!row) {
          await tx.onCallWeek.create({ data: { tenantId: auth.tenantId, weekStart: toDb(weekStart), userId } });
          created++;
        } else if (row.userId !== userId) {
          await tx.onCallWeek.update({ where: { id: row.id }, data: { userId, version: { increment: 1 } } });
          updated++;
        }
      }
      // Denetim 24.12.2026 (backend-saha-13): planla nöbet alan kişiye tek bildirim (tek haftaysa hafta, çoksa özet);
      // nöbeti başkasına geçen kişiye hafta başına bildirim. İşlemi yapanın kendisine gitmez.
      for (const [userId, ws] of gained) {
        if (userId === auth.userId) continue;
        if (ws.length === 1) await notifyUsers(tx, auth.tenantId, [userId], ONCALL_ASSIGNED_NOTIFICATION, { weekStart: ws[0]!, weekEnd: addDays(ws[0]!, 6) });
        else await notifyUsers(tx, auth.tenantId, [userId], ONCALL_ASSIGNED_MANY_NOTIFICATION, { count: ws.length, weekStart: ws[0]!, weekEnd: addDays(ws[0]!, 6) });
      }
      for (const [userId, ws] of lost) {
        if (userId === auth.userId) continue;
        for (const w of ws.slice(0, 5)) await notifyUsers(tx, auth.tenantId, [userId], ONCALL_REMOVED_NOTIFICATION, { weekStart: w, weekEnd: addDays(w, 6) });
      }
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'oncall.rotate',
        entityType: 'on_call_week',
        after: { startWeek: start, weeks: input.weeks, userIds: input.userIds, overwrite: input.overwrite, plan },
        ip,
      });
      return { created, updated, skipped };
    });
  }

  private async assertStaff(tx: Tx, ids: string[]) {
    const found = await tx.user.count({ where: { ...staffWhere, id: { in: ids } } });
    if (found !== new Set(ids).size) throw Errors.badRequest('STAFF_NOT_FOUND');
  }
}

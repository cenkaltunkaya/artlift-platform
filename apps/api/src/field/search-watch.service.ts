import { Injectable, Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { istanbulDate, SCOPED_SEARCH_DAILY_ALERT, searchKey } from '@artlift/shared';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../common/request.js';
import { usersWithPermission } from '../contracts/common.js';
import { PrismaService } from '../db/prisma.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { isAssignedScope } from './assigned-scope.js';

/**
 * Denetim 24.12.2026 (guvenlik-04): "yalnız kendi işleri" kapsamındaki kişinin (teknisyen) gün içindeki farklı aramaları
 * sayılır; `SCOPED_SEARCH_DAILY_ALERT` aşılınca yetkiliye günde bir kez bildirim gider. Arama ENGELLENMEZ. Yazarken
 * uzayan/kısalan aynı kelime ("ye" → "yeşil") ve aynı kelimenin birden çok listede aranması tek arama sayılır. Aranan
 * kelimelerin listesi tutulmaz (yalnız sonuncusu, karşılaştırma için).
 */
@Injectable()
export class SearchWatchService {
  private readonly logger = new Logger('Arama');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Sayaç hatası aramayı bozmaz. */
  async record(auth: AuthContext, q: string | undefined) {
    const term = searchKey(q ?? '').slice(0, 100);
    if (!term || !isAssignedScope(auth) || auth.viewAs) return;
    try {
      await this.count(auth, term);
    } catch (e) {
      this.logger.error(e);
    }
  }

  private count(auth: AuthContext, term: string) {
    const day = istanbulDate();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Tek komut: aynı anda gelen istekler (genel arama 2-3 ucu birden çağırır) satır kilidiyle sıralanır.
      const [row] = await tx.$queryRaw<{ count: number; alert: boolean }[]>`
        INSERT INTO scoped_search_day AS s (id, tenant_id, user_id, day, count, last_term, updated_at)
        VALUES (${uuidv7()}::uuid, ${auth.tenantId}::uuid, ${auth.userId}::uuid, ${day}::date, 1, ${term}, now())
        ON CONFLICT (tenant_id, user_id, day) DO UPDATE SET
          count = s.count + CASE WHEN starts_with(EXCLUDED.last_term, s.last_term) OR starts_with(s.last_term, EXCLUDED.last_term) THEN 0 ELSE 1 END,
          last_term = EXCLUDED.last_term,
          updated_at = now()
        RETURNING count, (count > ${SCOPED_SEARCH_DAILY_ALERT} AND alerted_at IS NULL) AS alert`;
      if (!row?.alert) return;
      await tx.scopedSearchDay.updateMany({ where: { userId: auth.userId, day: new Date(`${day}T00:00:00Z`) }, data: { alertedAt: new Date() } });
      const who = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true } });
      const recipients = (await usersWithPermission(tx, 'report.audit_exports')).filter((id) => id !== auth.userId);
      await notifyUsers(tx, auth.tenantId, recipients, 'field.search_burst', { url: `/users/${auth.userId}`, name: `${who.firstName} ${who.lastName}`.trim(), count: row.count });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: null,
        action: 'field.search_alert',
        entityType: 'user',
        entityId: auth.userId,
        after: { count: row.count, recipients: recipients.length },
      });
    });
  }
}

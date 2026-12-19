import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectAuditActions, hasAuditLabel } from '../../../packages/i18n/scripts/audit-actions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const messages = (l: string) => JSON.parse(readFileSync(join(here, '../../../packages/i18n/messages', `${l}.json`), 'utf8')) as unknown;

/** Hata avı H1 (19.12.2026): işlem geçmişinde eylemlerin çoğu ham kod olarak görünüyordu. */
describe('İşlem geçmişi eylem adları', () => {
  const { actions, unknownTemplates } = collectAuditActions(join(here, '../src'));

  it('koddaki eylemler bulunur (şablonlu eylemler dahil)', () => {
    expect(unknownTemplates).toEqual([]);
    expect(actions.length).toBeGreaterThan(250);
    for (const a of ['workorder.deliver', 'report.export', 'account.charge_work_order', 'stock.usage', 'settings.quote', 'fault.manager_sms', 'quote.schedule_fault']) expect(actions).toContain(a);
  });

  it.each(['tr', 'en'])('%s: her eylemin okunur adı var', (l) => {
    const m = messages(l);
    expect(actions.filter((a) => !hasAuditLabel(m, a))).toEqual([]);
  });
});

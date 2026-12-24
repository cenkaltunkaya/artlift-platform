/**
 * mobil-26 (5) — ofis "Diğer" ekranındaki web bağlantıları yetkiye göre süzülür (yetkisiz kişi web'de "yetkiniz yok"
 * görmesin). İzin anahtarları web yan menüsüyle aynıdır (apps/web/src/components/nav.ts); asıl denetim sunucudadır.
 */
export type OfficeLinkKey = 'approvals' | 'unprocessed' | 'maintenance' | 'quotes' | 'stock' | 'reports' | 'settings';

const ANY: Record<OfficeLinkKey, readonly string[]> = {
  approvals: ['leave.approve', 'advance.manage', 'expense.approve', 'attendance.manage', 'quote.create', 'quote.read', 'portal.manage', 'inspection.manage', 'field.unprocessed', 'user.archive', 'maintenance.manage'],
  unprocessed: ['field.unprocessed'],
  maintenance: ['maintenance.read'],
  quotes: ['quote.read'],
  stock: ['stock.read'],
  reports: ['report.read', 'report.dashboard', 'report.export', 'report.profit', 'report.audit_exports'],
  settings: ['settings.read'],
};

export const OFFICE_LINKS: { key: OfficeLinkKey; path: string }[] = [
  { key: 'approvals', path: '/staff/approvals' },
  { key: 'unprocessed', path: '/field-unprocessed' },
  { key: 'maintenance', path: '/maintenance' },
  { key: 'quotes', path: '/quotes' },
  { key: 'stock', path: '/stock/materials' },
  { key: 'reports', path: '/reports' },
  { key: 'settings', path: '/settings' },
];

export function officeLinks(permissions: readonly string[]): { key: OfficeLinkKey; path: string }[] {
  const has = new Set(permissions);
  return OFFICE_LINKS.filter((l) => ANY[l.key].some((p) => has.has(p)));
}

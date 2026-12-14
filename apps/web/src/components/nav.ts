import type { Permission } from '@artlift/shared';
import { ArrowUpDown, Building, CalendarClock, ClipboardCheck, Home, Siren, TriangleAlert, UserCheck, UsersRound, Wrench, History, LayoutDashboard, Settings, ShieldCheck, Upload, Users, type LucideIcon } from 'lucide-react';

/** audience 'customer': yalnızca müşteri tarafı kişilere görünür (diğerleri yalnızca şirket tarafına). */
export type NavItem = { href: string; key: string; icon: LucideIcon; permission?: Permission; audience?: 'customer' };
export type NavGroup = { key: string; items: NavItem[] };

/**
 * Yan menü. Yeni modüller (bakım, arıza...) kendi aşamalarında buraya eklenir.
 * Kullanıcının izni olmayan öğe gösterilmez; sunucu yine de her isteği ayrıca denetler.
 */
export const NAV: NavGroup[] = [
  {
    key: 'portal',
    items: [
      { href: '/portal', key: 'portalHome', icon: Home, permission: 'portal.read', audience: 'customer' },
      { href: '/portal/approvals', key: 'portalApprovals', icon: UserCheck, permission: 'portal.approve', audience: 'customer' },
    ],
  },
  { key: 'general', items: [{ href: '/', key: 'dashboard', icon: LayoutDashboard }] },
  {
    key: 'maintenance',
    items: [
      { href: '/field/faults', key: 'fieldFaults', icon: Siren, permission: 'fault.claim' },
      { href: '/field', key: 'field', icon: Wrench, permission: 'maintenance.perform' },
      { href: '/faults', key: 'faults', icon: TriangleAlert, permission: 'fault.read' },
      { href: '/maintenance', key: 'maintenance', icon: ClipboardCheck, permission: 'maintenance.read' },
    ],
  },
  {
    key: 'registry',
    items: [
      { href: '/customers', key: 'customers', icon: Building, permission: 'customer.read' },
      { href: '/elevators', key: 'elevators', icon: ArrowUpDown, permission: 'elevator.read' },
      { href: '/import', key: 'import', icon: Upload, permission: 'customer.import' },
    ],
  },
  {
    key: 'staff',
    items: [
      { href: '/users', key: 'users', icon: Users, permission: 'user.read' },
      { href: '/on-call', key: 'onCall', icon: CalendarClock, permission: 'oncall.read' },
      { href: '/portal-users', key: 'portalUsers', icon: UsersRound, permission: 'portal.manage' },
    ],
  },
  {
    key: 'admin',
    items: [
      { href: '/roles', key: 'roles', icon: ShieldCheck, permission: 'role.read' },
      { href: '/settings', key: 'settings', icon: Settings, permission: 'settings.read' },
      { href: '/audit', key: 'audit', icon: History, permission: 'audit.read' },
    ],
  },
];

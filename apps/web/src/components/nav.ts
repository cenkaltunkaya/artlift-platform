import type { Permission } from '@artlift/shared';
import { ArrowUpDown, Building, CalendarClock, History, LayoutDashboard, Settings, ShieldCheck, Upload, Users, type LucideIcon } from 'lucide-react';

export type NavItem = { href: string; key: string; icon: LucideIcon; permission?: Permission };
export type NavGroup = { key: string; items: NavItem[] };

/**
 * Yan menü. Yeni modüller (bakım, arıza...) kendi aşamalarında buraya eklenir.
 * Kullanıcının izni olmayan öğe gösterilmez; sunucu yine de her isteği ayrıca denetler.
 */
export const NAV: NavGroup[] = [
  { key: 'general', items: [{ href: '/', key: 'dashboard', icon: LayoutDashboard }] },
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

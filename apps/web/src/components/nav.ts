import type { Permission } from '@artlift/shared';
import { History, LayoutDashboard, Settings, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

export type NavItem = { href: string; key: string; icon: LucideIcon; permission?: Permission };
export type NavGroup = { key: string; items: NavItem[] };

/**
 * Yan menü. Yeni modüller (cariler, asansörler, bakım, arıza...) kendi aşamalarında buraya eklenir.
 * Kullanıcının izni olmayan öğe gösterilmez; sunucu yine de her isteği ayrıca denetler.
 */
export const NAV: NavGroup[] = [
  { key: 'general', items: [{ href: '/', key: 'dashboard', icon: LayoutDashboard }] },
  {
    key: 'admin',
    items: [
      { href: '/users', key: 'users', icon: Users, permission: 'user.read' },
      { href: '/roles', key: 'roles', icon: ShieldCheck, permission: 'role.read' },
      { href: '/settings', key: 'settings', icon: Settings, permission: 'settings.read' },
      { href: '/audit', key: 'audit', icon: History, permission: 'audit.read' },
    ],
  },
];

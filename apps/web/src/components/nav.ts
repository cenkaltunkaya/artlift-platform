import type { Permission } from '@artlift/shared';
import { REPORT_MENU_PERMS } from '@/lib/reports';
import { DatabaseBackup, Eraser, CloudOff, UserX, BarChart3, CalendarCheck, Gauge, PieChart, PackageSearch, CalendarDays, Clock, IdCard, Inbox, UserRound, MessagesSquare, Banknote, BookOpenCheck, FileSpreadsheet, HandCoins, Landmark, ReceiptText, ScrollText, Wallet, HardHat, Hammer, FileSignature, FileText, ArrowLeftRight, ClipboardList, Package, Truck, Warehouse, ArrowUpDown, Building, CalendarClock, ClipboardCheck, Home, Siren, TriangleAlert, UserCheck, UsersRound, Wrench, History, LayoutDashboard, Settings, ShieldCheck, BadgeCheck, ClipboardPen, Upload, Users, type LucideIcon } from 'lucide-react';

/** audience 'customer': yalnızca müşteri tarafı kişilere görünür (diğerleri yalnızca şirket tarafına). */
export type NavItem = {
  href: string;
  key: string;
  icon: LucideIcon;
  permission?: Permission;
  audience?: 'customer';
  /** İzne ek görünürlük kuralı (yalnızca menü içindir; sunucu her isteği ayrıca denetler). */
  when?: (can: (p: Permission) => boolean) => boolean;
  /** Menüde sayı rozeti (ör. açık işlenemeyen saha kaydı sayısı). */
  count?: 'fieldUnprocessed' | 'approvals';
};
export type NavGroup = { key: string; items: NavItem[] };

/**
 * Yan menü. Yeni modüller (bakım, arıza...) kendi aşamalarında buraya eklenir.
 * Kullanıcının izni olmayan öğe gösterilmez; sunucu yine de her isteği ayrıca denetler.
 */
/** Onaylar kutusuna iş düşüren izinler (lib/approval-inbox.ts ile aynı liste). */
export const APPROVAL_PERMS: Permission[] = ['leave.approve', 'advance.manage', 'expense.approve', 'attendance.manage', 'quote.create', 'quote.read', 'portal.manage', 'inspection.manage', 'field.unprocessed', 'user.archive'];

export const NAV: NavGroup[] = [
  {
    key: 'portal',
    items: [
      { href: '/portal', key: 'portalHome', icon: Home, permission: 'portal.read', audience: 'customer' },
      { href: '/portal/quotes', key: 'portalQuotes', icon: FileText, permission: 'portal.quote', audience: 'customer' },
      { href: '/portal/work-orders', key: 'portalWorkOrders', icon: HardHat, permission: 'portal.workorder', audience: 'customer' },
      { href: '/portal/approvals', key: 'portalApprovals', icon: UserCheck, permission: 'portal.approve', audience: 'customer' },
      { href: '/portal/account', key: 'portalAccount', icon: Wallet, permission: 'portal.account', audience: 'customer' },
      // Aşama 13: bina yöneticisine aylık bakım özeti
      { href: '/portal/reports/monthly', key: 'portalMonthly', icon: CalendarCheck, permission: 'portal.report_monthly', audience: 'customer' },
    ],
  },
  {
    key: 'general',
    items: [
      { href: '/', key: 'dashboard', icon: LayoutDashboard },
      // 32. tur: tek Onaylar kutusu (izin/avans/harcama + parça fiyatı, portal kaydı, denetim, saha kaydı, hesap silme).
      { href: '/staff/approvals', key: 'staffApprovals', icon: Inbox, when: (can) => APPROVAL_PERMS.some((p) => can(p)), count: 'approvals' },
      // 18.12 Cenk: "Benim işlerim" en üstte, Ana sayfa ve Onaylar'ın altında (Aşama 12: kişinin kendi izin, mesai, harcama, avans, zimmet ve performans ekranları).
      { href: '/me', key: 'me', icon: UserRound, when: (can) => can('leave.request') || can('attendance.record') || can('expense.submit') || can('advance.request') },
    ],
  },
  {
    // Aşama 13: raporlar menüsü ve yönetim paneli (rapor sayfaları kendi izinlerini ayrıca denetler)
    key: 'reports',
    items: [
      { href: '/reports/dashboard', key: 'reportsDashboard', icon: Gauge, permission: 'report.dashboard' },
      { href: '/reports', key: 'reports', icon: PieChart, when: (can) => REPORT_MENU_PERMS.some((p) => can(p)) },
    ],
  },
  {
    key: 'maintenance',
    items: [
      { href: '/field/faults', key: 'fieldFaults', icon: Siren, permission: 'fault.claim' },
      { href: '/field', key: 'field', icon: Wrench, permission: 'maintenance.perform' },
      { href: '/faults', key: 'faults', icon: TriangleAlert, permission: 'fault.read' },
      // Ek istekler 1: sahadan acil parça talepleri (fiyatlama ve gönderim ofiste)
      { href: '/part-requests', key: 'partRequests', icon: PackageSearch, permission: 'quote.create' },
      { href: '/maintenance', key: 'maintenance', icon: ClipboardCheck, permission: 'maintenance.read' },
      // Aşama 14: telefondan gelip sunucunun kabul etmediği saha kayıtları (ofis bağlar veya kapatır)
      { href: '/field-unprocessed', key: 'fieldUnprocessed', icon: CloudOff, permission: 'field.unprocessed', count: 'fieldUnprocessed' },
    ],
  },
  {
    key: 'projects',
    items: [
      { href: '/field/work-orders', key: 'fieldWorkOrders', icon: Hammer, permission: 'workorder.perform' },
      { href: '/work-orders', key: 'workOrders', icon: HardHat, permission: 'workorder.read' },
    ],
  },
  {
    key: 'inspections',
    items: [
      { href: '/field/inspections', key: 'fieldInspections', icon: ClipboardPen, permission: 'inspection.record' },
      // Ofis listesi: denetim yöneten veya yalnızca okuyan (sahadan kayıt girmeyen) personel; teknisyen saha ekranını kullanır.
      { href: '/inspections', key: 'inspections', icon: BadgeCheck, permission: 'inspection.read', when: (can) => can('inspection.manage') || !can('inspection.record') },
    ],
  },
  {
    key: 'account',
    items: [
      // Teknisyen: kendi kasası ve aldığı tahsilatlar (ofis tahsilat listesini kullanır).
      { href: '/field/payments', key: 'fieldPayments', icon: HandCoins, permission: 'payment.collect', when: (can) => !can('payment.read') },
      { href: '/account', key: 'accountBalances', icon: Wallet, permission: 'account.read' },
      { href: '/account/payments', key: 'payments', icon: ReceiptText, permission: 'payment.read' },
      { href: '/account/cash', key: 'cashAccounts', icon: Landmark, permission: 'payment.read' },
      { href: '/account/cheques', key: 'cheques', icon: Banknote, permission: 'payment.read' },
      { href: '/account/pending', key: 'pendingCharges', icon: BookOpenCheck, permission: 'account.read' },
      { href: '/account/invoicing', key: 'invoicing', icon: FileSpreadsheet, permission: 'account.read' },
      { href: '/account/opening', key: 'opening', icon: ScrollText, permission: 'account.manage' },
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
    key: 'sales',
    items: [
      { href: '/quotes', key: 'quotes', icon: FileText, permission: 'quote.read' },
      { href: '/contracts', key: 'contracts', icon: FileSignature, permission: 'contract.read' },
    ],
  },
  {
    key: 'stock',
    items: [
      { href: '/stock/my', key: 'myStock', icon: Truck, permission: 'stock.read_own' },
      { href: '/stock/materials', key: 'materials', icon: Package, permission: 'stock.read' },
      { href: '/stock/depots', key: 'depots', icon: Warehouse, permission: 'stock.read' },
      { href: '/stock/movements', key: 'movements', icon: ArrowLeftRight, permission: 'stock.read' },
      { href: '/stock/count', key: 'stockCount', icon: ClipboardList, permission: 'stock.count' },
    ],
  },
  {
    key: 'hr',
    items: [
      { href: '/staff', key: 'staffCards', icon: IdCard, permission: 'staff.read' },
      { href: '/staff/leave', key: 'leaveList', icon: CalendarDays, permission: 'leave.read' },
      { href: '/staff/timesheets', key: 'timesheets', icon: Clock, permission: 'attendance.read' },
      { href: '/staff/advances', key: 'advances', icon: HandCoins, permission: 'advance.manage' },
      { href: '/staff/expenses', key: 'expenses', icon: ReceiptText, permission: 'expense.approve' },
      { href: '/staff/assets', key: 'assets', icon: Package, permission: 'asset.read' },
      { href: '/staff/performance', key: 'performance', icon: BarChart3, permission: 'performance.read' },
    ],
  },
  {
    key: 'staff',
    items: [
      { href: '/users', key: 'users', icon: Users, permission: 'user.read' },
      { href: '/on-call', key: 'onCall', icon: CalendarClock, permission: 'oncall.read' },
      { href: '/portal-users', key: 'portalUsers', icon: UsersRound, permission: 'portal.manage' },
      // Aşama 14: personelin "hesabımı sil" talepleri
      { href: '/account-deletion-requests', key: 'accountDeletionRequests', icon: UserX, permission: 'user.archive' },
    ],
  },
  {
    key: 'admin',
    items: [
      { href: '/roles', key: 'roles', icon: ShieldCheck, permission: 'role.read' },
      { href: '/settings', key: 'settings', icon: Settings, permission: 'settings.read' },
      { href: '/messages', key: 'messages', icon: MessagesSquare, permission: 'message.read' },
      { href: '/audit', key: 'audit', icon: History, permission: 'audit.read' },
      // Aşama 15: yedekler ve tek tuşla geri dönüş (yalnız ana firmada; sunucu izni etkin izinlere orada ekler)
      { href: '/system/backups', key: 'backups', icon: DatabaseBackup, permission: 'system.backup' },
      // Aşama 15: test verisi tarama listesi (yalnız gösterir; canlıya geçiş günü onaya sunulur)
      { href: '/system/data-cleanup', key: 'dataCleanup', icon: Eraser, permission: 'system.backup' },
    ],
  },
];

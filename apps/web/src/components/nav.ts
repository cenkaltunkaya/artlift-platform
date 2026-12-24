import { isFieldPerson as sharedIsFieldPerson, type Permission } from '@artlift/shared';
import { REPORT_MENU_PERMS } from '@/lib/reports';
import { CalendarCheck, Gauge, MapPinned, PieChart, PackageSearch, CalendarDays, Clock, Inbox, MessagesSquare, Banknote, CalendarRange, HandCoins, Landmark, ReceiptText, Wallet, HardHat, Hammer, FileSignature, FileText, ArrowLeftRight, ClipboardList, Package, Truck, Warehouse, Building, CalendarClock, Home, QrCode, UserCheck, UsersRound, History, LayoutDashboard, Settings, BadgeCheck, BarChart3, ClipboardPen, CloudOff, CloudUpload, UserX, Users, Bell, BellRing, FolderDown, Tags, MessageSquareText, ShoppingCart, BookUser, PhoneCall, Trash2, Megaphone, MessageCircle, ListTodo, Handshake, Zap, FolderOpen, Table2, type LucideIcon } from 'lucide-react';
import { ElevatorIcon, FaultIcon, MaintenanceIcon, ProfileIcon, MyWorkIcon } from '@/components/icons';

type Can = (p: Permission) => boolean;

/** Menü maddesinin açtığı tek sayfa (birleşen maddelerde her sekme/alt sayfa bir NavPage'dir). */
export type NavPage = {
  href: string;
  /** Çeviri anahtarı (nav.*). */
  key: string;
  permission?: Permission;
  /** İzne ek görünürlük kuralı (sunucu her isteği ayrıca denetler). */
  when?: (can: Can) => boolean;
  /** Birleşen maddede yalnız bu sayfa izinliyse madde bu adla görünür (ofiste "Avans ve harcamalar" yerine "Harcamalar"). */
  solo?: boolean;
};

/** audience 'customer': yalnızca müşteri tarafı kişilere görünür; 'all': her iki tarafa (diğerleri yalnızca şirket tarafına). */
export type Audience = 'customer' | 'all';
export type NavItem = NavPage & {
  icon: LucideIcon;
  audience?: Audience;
  /**
   * Yalnız menüde gizleme kuralı. Sayfa adresle, QR ile ve Ctrl+K aramasıyla açılmaya devam eder
   * (ör. yetkilinin menüsünde saha kopyaları yok; onlara "Benim işlerim"den gider).
   */
  inMenu?: (can: Can) => boolean;
  /** false: menüde hiç durmaz (Onaylar ya da Ayarlar içinden açılır); arama ve sayfa izni için listede kalır. */
  menu?: false;
  /** menu:false sayfada aramada gösterilecek üst madde (ör. Onaylar). */
  under?: string;
  /** Yalnız teknisyenin düz menüsünde görünür (QR okut). */
  flatOnly?: true;
  /** Menüde sayı rozeti. */
  count?: 'fieldUnprocessed' | 'approvals' | 'portalMessages' | 'customerMessages' | 'pendingOps';
  /**
   * Bu maddede birleşen sayfalar (sekme ya da alt bölüm). Madde ilk izinli sayfaya gider ve bunların hepsinde
   * seçili görünür. Verilirse maddenin kendi href/permission'ı yerine bunlar geçerlidir.
   */
  pages?: NavPage[];
  /** Menüde bu maddeyi seçili gösteren başka adresler (ör. Onaylar'a taşınan sayfalar). */
  also?: string[];
  /** Ctrl+K araması için eski adlar (nav.alias.*); eski ad yazılınca da bulunur. */
  alias?: string[];
};
export type NavGroup = { key: string; items: NavItem[] };

/** Onaylar kutusuna iş düşüren izinler (lib/approval-inbox.ts ile aynı liste). */
export const APPROVAL_PERMS: Permission[] = ['leave.approve', 'advance.manage', 'expense.approve', 'attendance.manage', 'quote.create', 'quote.read', 'portal.manage', 'inspection.manage', 'field.unprocessed', 'user.archive', 'maintenance.manage', 'account.manage', 'contract.manage'];

/** Benim işlerim sayfasındaki saha bağlantılarının izinleri (yetkilinin menüsünden kalkan saha listeleri buradan açılır). */
export const FIELD_SHORTCUT_PERMS: Permission[] = ['fault.claim', 'maintenance.perform', 'workorder.perform', 'inspection.record', 'stock.read_own'];

/**
 * Çekim yokken telefonda kuyruğa giren saha işlemlerinin izinleri (bakım/arıza formu, iş emri, denetim, tahsilat,
 * giriş-çıkış, harcama). Bunlardan biri olan herkes menüde "Bekleyen işlemler"i görür (24.12.2026).
 */
export const PENDING_OPS_PERMS: Permission[] = ['maintenance.perform', 'fault.claim', 'workorder.perform', 'inspection.record', 'payment.collect', 'attendance.record', 'expense.submit'];

const reportsAllowed = (can: Can) => REPORT_MENU_PERMS.some((p) => can(p));
/** Ofis denetim listesi: denetim yöneten veya yalnızca okuyan (sahadan kayıt girmeyen) personel. */
const officeInspections = (can: Can) => can('inspection.read') && (can('inspection.manage') || !can('inspection.record'));

/**
 * Yan menü (menü sadeleştirme, 19.12.2026 Cenk onayı; docs/01 ve docs/02'deki bölüm).
 * Gruplar (24.12.2026): Genel, İdari işler, Saha işleri, Müşteriler, Finans, Stok, Personel, Ayarlar.
 * Kullanıcının izni olmayan madde gösterilmez; sunucu yine de her isteği ayrıca denetler.
 * Menüden kalkan hiçbir sayfa silinmez: adresi, araması ve sayfa izni bu listede durur.
 */
export const NAV: NavGroup[] = [
  {
    key: 'portal',
    items: [
      { href: '/portal', key: 'portalHome', icon: Home, permission: 'portal.read', audience: 'customer' },
      // 22.12.2026 (Cenk): Mesajlar — duyurular ve konuşmalar tek yerde; okunmamış sayısı rozette.
      { href: '/portal/messages', key: 'portalMessages', icon: MessagesSquare, permission: 'portal.read', audience: 'customer', count: 'portalMessages' },
      { href: '/portal/quotes', key: 'portalQuotes', icon: FileText, permission: 'portal.quote', audience: 'customer' },
      { href: '/portal/work-orders', key: 'portalWorkOrders', icon: HardHat, permission: 'portal.workorder', audience: 'customer' },
      { href: '/portal/approvals', key: 'portalApprovals', icon: UserCheck, permission: 'portal.approve', audience: 'customer' },
      { href: '/portal/account', key: 'portalAccount', icon: Wallet, permission: 'portal.account', audience: 'customer' },
      // Ar-Ge tur 11: belgeler tek yerde (her tür kendi kuralıyla sunucuda süzülür)
      { href: '/portal/documents', key: 'portalDocuments', icon: FolderOpen, permission: 'portal.read', audience: 'customer' },
      // Aşama 13: bina yöneticisine aylık bakım özeti
      { href: '/portal/reports/monthly', key: 'portalMonthly', icon: CalendarCheck, permission: 'portal.report_monthly', audience: 'customer' },
      // Ar-Ge tur 9: bina yöneticisine performans karnesi
      { href: '/portal/reports/scorecard', key: 'portalScorecard', icon: Gauge, permission: 'portal.report_monthly', audience: 'customer' },
    ],
  },
  {
    key: 'general',
    items: [
      { href: '/', key: 'dashboard', icon: LayoutDashboard },
      // 24.12.2026 Cenk: "Aktif şantiyeler" Ana sayfa'nın hemen altında (iş emirleri sayfası; eski ad Ctrl+K'da bulunur).
      { href: '/work-orders', key: 'workOrders', icon: HardHat, permission: 'workorder.read', alias: ['workOrders'] },
      // 18.12 Cenk: "Benim işlerim" Ana sayfa'nın altında. Yetkili saha listelerine buradan gider.
      { href: '/me', key: 'me', icon: MyWorkIcon, when: (can) => can('leave.request') || can('attendance.record') || can('expense.submit') || can('advance.request') || FIELD_SHORTCUT_PERMS.some((p) => can(p)) },
      // Ar-Ge tur 11: görevler (bana atanan / açtıklarım / tümü); teknisyen yalnız kendisine atananları görür.
      { href: '/tasks', key: 'tasks', icon: ListTodo, permission: 'task.read' },
      // Çözüm ortakları (24.12.2026, Cenk): tedarikçi kartları rehberi (Ametal, Yükseliş...). Stok > Satın alma'da da sekme.
      { href: '/stock/suppliers', key: 'partners', icon: Handshake, permission: 'stock.read' },
      // 24.12.2026 Cenk: çekim yokken telefonda kalan kayıtlar tek listede; bekleyen sayısı rozette.
      { href: '/pending', key: 'pendingOps', icon: CloudUpload, when: (can) => PENDING_OPS_PERMS.some((p) => can(p)), count: 'pendingOps' },
      // Ar-Ge tur 7 (aşağıdaki ek kayıtlar): izin `when` ile verilir; yalnız aramayı süzer, sayfanın kendi yetki ekranı değişmez.
      // Menüde durmayan kişisel sayfalar Ctrl+K ile de bulunur (zil ve profil menüsünden açılırlar).
      { href: '/notifications', key: 'notifications', icon: Bell, audience: 'all', menu: false },
      { href: '/profile', key: 'profile', icon: ProfileIcon, audience: 'all', menu: false },
      { href: '/profile/notifications', key: 'notificationPrefs', icon: BellRing, audience: 'all', menu: false, under: 'profile' },
    ],
  },
  {
    // 24.12.2026 Cenk: "Saha işlerinin hemen üstüne İdari işler": onaylar, teklifler, teklif takip, sözleşmeler, raporlar,
    // nöbet takvimi, parça talepleri. Satış ve Raporlar grupları buraya katıldı.
    key: 'admin',
    items: [
      // Tek Onaylar kutusu. İşlenemeyen saha kayıtları ve Hesap silme talepleri menüden buraya taşındı (sayfaları duruyor).
      { href: '/staff/approvals', key: 'staffApprovals', icon: Inbox, when: (can) => APPROVAL_PERMS.some((p) => can(p)), count: 'approvals', also: ['/field-unprocessed', '/account-deletion-requests'] },
      // Menüde yok: Onaylar kutusundan açılır.
      { href: '/field-unprocessed', key: 'fieldUnprocessed', icon: CloudOff, permission: 'field.unprocessed', menu: false, under: 'staffApprovals' },
      { href: '/account-deletion-requests', key: 'accountDeletionRequests', icon: UserX, permission: 'user.archive', menu: false, under: 'staffApprovals' },
      // 24.12.2026 01:50 Cenk sırası: Onaylar, Parça talepleri, Teklif takip, Teklifler, Sözleşmeler, Nöbet takvimi, Raporlar.
      // Ek istekler 1: sahadan acil parça talepleri (fiyatlama ve gönderim ofiste)
      { href: '/part-requests', key: 'partRequests', icon: PackageSearch, permission: 'quote.create', alias: ['partRequests'] },
      // 24.12.2026 Cenk: bütün türlerin teklifleri tek tabloda, satırdan durum değiştirme (docs/01 "Teklif takip").
      { href: '/quotes/tracking', key: 'quoteTracking', icon: Table2, permission: 'quote.read' },
      { href: '/quotes', key: 'quotes', icon: FileText, permission: 'quote.read' },
      // Sözleşmesiz asansörler Sözleşmeler'in ikinci sekmesi.
      { href: '/contracts', key: 'contracts', icon: FileSignature, pages: [{ href: '/contracts', key: 'contracts', permission: 'contract.read' }, { href: '/contracts/uncovered', key: 'uncoveredElevators', permission: 'contract.read' }] },
      { href: '/on-call', key: 'onCall', icon: CalendarClock, permission: 'oncall.read' },
      // Raporlar'ın ilk sekmesi Yönetim paneli (izni olana).
      { href: '/reports', key: 'reports', icon: PieChart, pages: [{ href: '/reports/dashboard', key: 'reportsDashboard', permission: 'report.dashboard' }, { href: '/reports', key: 'reports', when: reportsAllowed }] },
      // Ar-Ge tur 7: arka planda hazırlanan Excel dosyaları (Excel penceresinden de açılır).
      { href: '/reports/exports', key: 'myExports', icon: FolderDown, when: (can) => can('report.export'), menu: false, under: 'reports' },
    ],
  },
  {
    key: 'field',
    items: [
      // Saha kopyaları yalnız ofis listesini görmeyen kişide (teknisyen) menüde durur.
      { href: '/field/scan', key: 'fieldScan', icon: QrCode, permission: 'maintenance.perform', flatOnly: true },
      { href: '/field/faults', key: 'fieldFaults', icon: FaultIcon, permission: 'fault.claim', inMenu: (can) => !can('fault.read') },
      { href: '/field', key: 'field', icon: MaintenanceIcon, permission: 'maintenance.perform', inMenu: (can) => !can('maintenance.read') },
      { href: '/field/work-orders', key: 'fieldWorkOrders', icon: Hammer, permission: 'workorder.perform', inMenu: (can) => !can('workorder.read'), alias: ['fieldWorkOrders'] },
      { href: '/field/inspections', key: 'fieldInspections', icon: ClipboardPen, permission: 'inspection.record', inMenu: (can) => !officeInspections(can) },
      { href: '/faults', key: 'faults', icon: FaultIcon, permission: 'fault.read', alias: ['faults'] },
      // Ar-Ge tur 10: ofisin dağıtım panosu (açık arızalar, günün bakımları, teknisyenler, harita); yalnız arıza atayana
      { href: '/dispatch', key: 'dispatch', icon: MapPinned, permission: 'fault.assign' },
      { href: '/maintenance', key: 'maintenance', icon: MaintenanceIcon, permission: 'maintenance.read', alias: ['maintenance'] },
      // Ar-Ge tur 11: tek takvim (bakım, denetim randevusu, izin, nöbet, tatil). Menüde yalnız ofiste; teknisyen kendi
      // takvimini adresle ve Ctrl+K aramasıyla açar (düz menüsü değişmedi).
      { href: '/calendar', key: 'calendar', icon: CalendarRange, when: (can) => can('maintenance.read') || can('maintenance.perform') },
      { href: '/inspections', key: 'inspections', icon: BadgeCheck, permission: 'inspection.read', when: officeInspections, alias: ['inspections'] },
    ],
  },
  {
    key: 'customers',
    items: [
      { href: '/customers', key: 'customers', icon: Building, permission: 'customer.read' },
      { href: '/contacts', key: 'contacts', icon: BookUser, permission: 'contact.read' },
      // Görüşme notları (20.12.2026): arıza dışı aramalar ve geri dönülecekler
      { href: '/calls', key: 'calls', icon: PhoneCall, permission: 'call.read' },
      // 22.12.2026 (Cenk): müşterinin portal/uygulamadan yazdığı mesajlar; teknisyende yalnız kendisine yazılanlar.
      { href: '/customer-messages', key: 'customerMessages', icon: MessageCircle, permission: 'conversation.reply', count: 'customerMessages', alias: ['customerMessages'] },
      { href: '/elevators', key: 'elevators', icon: ElevatorIcon, permission: 'elevator.read' },
      { href: '/portal-users', key: 'portalUsers', icon: UsersRound, permission: 'portal.manage' },
      // 22.12.2026 (Cenk): müşterilere duyuru (uygulama bildirimi, isteğe bağlı SMS).
      { href: '/announcements', key: 'announcements', icon: Megaphone, permission: 'announcement.manage', alias: ['announcements'] },
      // Ar-Ge tur 7: QR etiketi asansör listesinden seçilerek yazdırılır; aramada "etiket yazdır" buraya götürür.
      { href: '/elevators', key: 'labelPrint', icon: Tags, when: (can) => can('elevator.print_label'), menu: false, under: 'elevators' },
    ],
  },
  {
    key: 'finance',
    items: [
      // Teknisyen: kendi kasası ve aldığı tahsilatlar (ofis tahsilat listesini kullanır).
      { href: '/field/payments', key: 'fieldPayments', icon: HandCoins, permission: 'payment.collect', inMenu: (can) => !can('payment.read') },
      { href: '/account', key: 'accountBalances', icon: Wallet, permission: 'account.read' },
      { href: '/account/payments', key: 'payments', icon: ReceiptText, permission: 'payment.read' },
      { href: '/account/cash', key: 'cashAccounts', icon: Landmark, permission: 'payment.read' },
      { href: '/account/cheques', key: 'cheques', icon: Banknote, permission: 'payment.read' },
      // Ay sonu: Borç yazılacaklar + Faturalanacaklar iki sekme.
      { href: '/account/pending', key: 'monthEnd', icon: CalendarRange, pages: [{ href: '/account/pending', key: 'pendingCharges', permission: 'account.read' }, { href: '/account/invoicing', key: 'invoicing', permission: 'account.read' }] },
    ],
  },
  {
    key: 'stock',
    items: [
      { href: '/stock/my', key: 'myStock', icon: Truck, permission: 'stock.read_own', inMenu: (can) => !can('stock.read') },
      { href: '/stock/materials', key: 'materials', icon: Package, permission: 'stock.read' },
      { href: '/stock/purchase-orders', key: 'purchaseOrders', icon: ShoppingCart, permission: 'stock.read' },
      { href: '/stock/depots', key: 'depots', icon: Warehouse, permission: 'stock.read' },
      { href: '/stock/movements', key: 'movements', icon: ArrowLeftRight, permission: 'stock.read' },
      { href: '/stock/count', key: 'stockCount', icon: ClipboardList, permission: 'stock.count' },
    ],
  },
  {
    key: 'staff',
    items: [
      // Personel: tek liste (urun-30). /users bütün giriş hesaplarıdır; Personel sayfasındaki düğmeden açılır, sekme değildir.
      { href: '/staff', key: 'users', icon: Users, pages: [{ href: '/staff', key: 'staffCards', permission: 'staff.read' }, { href: '/users', key: 'users', permission: 'user.read' }] },
      { href: '/staff/leave', key: 'leaveList', icon: CalendarDays, permission: 'leave.read' },
      { href: '/staff/timesheets', key: 'timesheets', icon: Clock, permission: 'attendance.read' },
      // Avans ve harcamalar iki sekme; ofiste yalnız harcama izni olduğundan "Harcamalar" görünür.
      { href: '/staff/advances', key: 'advancesExpenses', icon: HandCoins, pages: [{ href: '/staff/advances', key: 'advances', permission: 'advance.manage', solo: true }, { href: '/staff/expenses', key: 'expenses', permission: 'expense.approve', solo: true }] },
      { href: '/staff/assets', key: 'assets', icon: Package, permission: 'asset.read' },
      { href: '/staff/performance', key: 'performance', icon: BarChart3, permission: 'performance.read' },
    ],
  },
  {
    key: 'settings',
    items: [
      // Ayarlar (eski "Firma ayarları"). Roller ve yetkiler, Veri aktarımı, Açılış Fişi, Yedekler ve Veri temizliği Ayarlar içinden açılır.
      {
        href: '/settings',
        key: 'settings',
        icon: Settings,
        alias: ['settings'],
        pages: [
          { href: '/settings', key: 'settings', permission: 'settings.read' },
          { href: '/roles', key: 'roles', permission: 'role.read' },
          { href: '/import', key: 'import', permission: 'customer.import' },
          { href: '/account/opening', key: 'opening', permission: 'account.manage' },
          // Aşama 15: yedekler ve test verisi tarama listesi (yalnız ana firmada; sunucu izni etkin izinlere orada ekler)
          { href: '/system/backups', key: 'backups', permission: 'system.backup' },
          { href: '/system/data-cleanup', key: 'dataCleanup', permission: 'system.backup' },
          // 21.12.2026: Sorunları tara (yalnız yetkili; sunucu bölümü ayrıca system.backup ister)
          { href: '/system/diagnostics', key: 'diagnostics', permission: 'system.diagnose' },
        ],
      },
      { href: '/messages', key: 'messages', icon: MessagesSquare, permission: 'message.read' },
      // Ar-Ge tur 7: Mesaj geçmişi ve Ayarlar'dan açılır; aramada "şablon" ile bulunur.
      // 23.12.2026: Hızlı oluştur menüsünün kişisel düzeni; herkese (şirket tarafı) açık, Ayarlar ve Profilim'den açılır.
      { href: '/settings/quick-menu', key: 'quickMenu', icon: Zap, when: () => true, menu: false, under: 'settings' },
      { href: '/settings/message-templates', key: 'messageTemplates', icon: MessageSquareText, when: (can) => can('message.settings'), menu: false, under: 'settings' },
      { href: '/audit', key: 'audit', icon: History, permission: 'audit.read' },
      // "Sil" düğmesi (20.12.2026): silinen kayıtlar ve "Geri getir".
      { href: '/deleted', key: 'deleted', icon: Trash2, permission: 'audit.read' },
    ],
  },
];

/** Teknisyenin düz menüsündeki sıra (grup başlığı yok). Listede olmayan izinli maddeler sona eklenir. */
const FLAT_ORDER = ['/', '/field/scan', '/field/faults', '/field', '/field/work-orders', '/field/inspections', '/field/payments', '/stock/my', '/customer-messages', '/on-call', '/calendar', '/me', '/tasks', '/pending'];
/**
 * Teknisyen menüsünde durmayan maddeler (asansöre QR, arama ya da iş kaydından ulaşılır). Ar-Ge tur 8 (22.12): ASSIGNED
 * kapsamlı kişi bu liste sayfalarını adresle de açamaz (yetki uyarısı; sunucu liste ucunda arama ister). Ayrıntı sayfaları açık.
 */
export const FLAT_HIDDEN = ['/customers', '/elevators'];

const allowed = (p: NavPage, can: Can) => (!p.permission || can(p.permission)) && (!p.when || p.when(can));

/** Menüde gösterilecek hali: izinli sayfalar, gideceği adres ve görünen ad. */
export type ResolvedItem = { item: NavItem; href: string; key: string; hrefs: string[] };

export function resolveItem(item: NavItem, can: Can): ResolvedItem | null {
  if (item.pages) {
    const ok = item.pages.filter((p) => allowed(p, can));
    if (!ok.length) return null;
    const key = ok.length === 1 && ok[0]!.solo ? ok[0]!.key : item.key;
    return { item, href: ok[0]!.href, key, hrefs: [...ok.map((p) => p.href), ...(item.also ?? [])] };
  }
  if (!allowed(item, can)) return null;
  return { item, href: item.href, key: item.key, hrefs: [item.href, ...(item.also ?? [])] };
}

/**
 * Teknisyen (saha kişisi) mi: ofis listelerini görmeyen, sahada iş yapan kişi. Telefondaki alt çubuk da aynı ayrımı yapar.
 * Teknisyenin menüsü grup başlığı olmayan tek düz listedir.
 */
export function isFieldPerson(can: Can) {
  return sharedIsFieldPerson(can); // kural ortak pakette (mimari-24)
}

/** Kişinin göreceği menü: gruplar (flat=false) ya da teknisyen için tek grup (flat=true). */
export function buildMenu(can: Can, isCustomer: boolean): { flat: boolean; groups: { key: string; items: ResolvedItem[] }[] } {
  const visible = (i: NavItem) => audienceFits(i.audience, isCustomer) && i.menu !== false && (!i.inMenu || i.inMenu(can));
  const flat = !isCustomer && isFieldPerson(can);
  const groups = NAV.map((g) => ({
    key: g.key,
    items: g.items
      .filter((i) => visible(i) && (flat || !i.flatOnly))
      .map((i) => resolveItem(i, can))
      .filter((x): x is ResolvedItem => !!x),
  })).filter((g) => g.items.length);
  if (!flat) return { flat, groups };
  const all = groups.flatMap((g) => g.items).filter((x) => !FLAT_HIDDEN.includes(x.item.href));
  const rank = (x: ResolvedItem) => {
    const i = FLAT_ORDER.indexOf(x.item.href);
    return i < 0 ? FLAT_ORDER.length : i;
  };
  return { flat, groups: [{ key: 'flat', items: all.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([x]) => x) }] };
}

/** Sayfa kişinin tarafına uygun mu (müşteri tarafı / şirket tarafı / ikisi). */
export const audienceFits = (audience: Audience | undefined, isCustomer: boolean) => audience === 'all' || (isCustomer ? audience === 'customer' : !audience);

/**
 * Sayfanın arama ve Hızlı menüdeki adı. "users" anahtarı kişilerin kayıtlı Hızlı menüsünde durduğu için değişmez; menü
 * maddesinin adı "Personel", /users sayfasının adı "Tüm giriş hesapları"dır (urun-30).
 */
export const pageLabelKey = (key: string) => (key === 'users' ? 'usersTab' : key);

/** Tüm sayfalar düz liste (menüde olmayanlar dahil): sayfa izni denetimi ve Ctrl+K araması için. */
export type FlatPage = NavPage & { icon: LucideIcon; audience?: Audience; group: string; parent?: string; alias?: string[] };
export const ALL_PAGES: FlatPage[] = NAV.flatMap((g) =>
  g.items.flatMap((i): FlatPage[] =>
    i.pages
      ? i.pages.map((p) => ({ ...p, icon: i.icon, audience: i.audience, group: g.key, parent: p.key === i.key ? undefined : i.key, alias: p.href === i.pages![0]!.href ? i.alias : undefined }))
      : [{ href: i.href, key: i.key, permission: i.permission, when: i.when, icon: i.icon, audience: i.audience, group: g.key, parent: i.under, alias: i.alias }],
  ),
);

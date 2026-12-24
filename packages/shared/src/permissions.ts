/**
 * İzin kataloğu. İzin anahtarları kodda sabittir; roller bu anahtarların
 * panelden düzenlenen kümeleridir. Yeni modül eklendikçe buraya eklenir.
 * Etiketler çeviri dosyalarında: permissions.<modül>.<eylem>
 */
export const PERMISSION_CATALOG = {
  user: ['read', 'create', 'update', 'archive', 'manage_sessions', 'reset_password'],
  role: ['read', 'manage'],
  settings: ['read', 'manage'],
  audit: ['read'],
  customer: ['read', 'create', 'update', 'archive', 'import'],
  /** Kişi rehberi (20.12.2026). read: rehber ve seçicide arama; manage: kişi ekleme, düzenleme, arşiv. */
  contact: ['read', 'manage'],
  /** Görüşme notu (20.12.2026). read: notları ve geri dönülecekleri görme; manage: not yazma, geri dönüldü işaretleme. */
  call: ['read', 'manage'],
  /**
   * Ar-Ge tur 11: görev ve hatırlatma. read: görevleri görme ve kendisine atananı tamamlama (kapsamı "kendi işleri" olan
   * yalnız kendisine atananları görür); manage: görev açma, düzenleme, iptal, herkesin görevini tamamlama.
   */
  task: ['read', 'manage'],
  building: ['read', 'create', 'update', 'archive'],
  elevator: ['read', 'create', 'update', 'archive', 'print_label', 'assign_technician'],
  oncall: ['read', 'manage'],
  maintenance: ['read', 'perform', 'skip_qr', 'manage'],
  /** Ek istekler 1: request_parts — sahada (varış yapılmış, kendisine atanmış) arızada acil parça talebi; fiyat görmez. */
  fault: ['read', 'open', 'claim', 'assign', 'manage', 'request_parts'],
  /** Aşama 7: quote — bina yöneticisi kapsamındaki teklifleri görür, onaylar/reddeder. */
  /** Aşama 8: workorder — bina yöneticisi kapsamındaki iş emirlerini görür (salt okuma + "Teslim aldım"). */
  /** Aşama 9: inspection — bina yöneticisi denetim geçmişini, raporları ve kusurları görür. */
  /** Aşama 10: account — bakiye, hareketler, ekstre ve makbuzlar; pay — online ödeme (bina yöneticisi). */
  /** Aşama 13: report_monthly — bina yöneticisi binasının aylık bakım özetini (ve PDF'ini) görür. */
  /** 22.12.2026: message — müşteri tarafı kişinin Mesajlar'dan firmaya yazması (tüm müşteri rolleri). */
  portal: ['read', 'report', 'approve', 'manage', 'quote', 'workorder', 'inspection', 'account', 'pay', 'report_monthly', 'message'],
  /** Aşama 6. read_own: yalnızca kendi araç deposu. view_cost: alış fiyatı ve stok değeri. */
  stock: ['read', 'manage', 'move', 'count', 'view_cost', 'read_own'],
  /** Aşama 7. view_cost: kalem maliyeti ve kâr (yalnızca iç ekranlar). */
  quote: ['read', 'create', 'send', 'record_decision', 'view_cost'],
  /** import: Liftdesk'ten toplu sözleşme üretimi (19.12.2026 Cenk: yetkili ve ofis; rolden açılıp kapatılır). */
  contract: ['read', 'manage', 'import'],
  /**
   * Aşama 8. manage: açma, planlama, iptal, malzeme sevki/iadesi; perform: sahada adım/foto/malzeme (yalnızca ekibinde
   * olduğu işler); deliver: tamamlama ve teslim (sorumlu teknisyen kendi işinde perform ile de yapar); view_cost: maliyet.
   * dispatch (24.12.2026 denetim, urun-15): yalnız depodan iş emrine malzeme sevki ve iadesi (depo görevlisi); iş emrini
   * görmek için ayrıca read gerekir, planlama/iptal yapamaz.
   */
  workorder: ['read', 'manage', 'perform', 'deliver', 'view_cost', 'dispatch'],
  /**
   * Aşama 9. read: denetim listesi ve kayıtlar; manage: kayıt girme/onaylama/düzeltme, randevu, kusur, ayarlar;
   * record: sahadan kayıt ve fotoğraf. "record" olup "manage" olmayan kullanıcı (teknisyen) yalnızca bakım teknisyeni
   * olduğu veya randevuya atandığı asansörleri görür.
   */
  inspection: ['read', 'manage', 'record'],
  /**
   * Aşama 10 (cari). read: bakiye, ekstre, faturalanacaklar; manage: elle borç/alacak, açılış bakiyesi, ters kayıt,
   * kısmi borç, ücret girme, hatırlatma; export: BAYT aktarımı ve fatura numarası yazma.
   */
  account: ['read', 'manage', 'export'],
  /**
   * Aşama 10 (tahsilat). read: tahsilat, kasa/banka ve çek listeleri; collect: tahsilat girme (yalnızca bu izinle
   * sahada: kendi personel kasası, bakım/arıza kapsamındaki cariler, nakit/çek); manage: hesaplar, virman, teslim alma,
   * ters kayıt, çek durumu; settings: online ödeme ayarları (yalnızca yetkili).
   */
  payment: ['read', 'collect', 'manage', 'settings'],
  /**
   * Aşama 11 (bildirim kanalları). read: mesaj geçmişi ve SMS kullanımı (ofis + yetkili); resend: elle yeniden gönderme;
   * settings: sessiz saat, SMS sınırı, mesaj metinleri, e-posta gönderen bilgileri, WhatsApp (yalnızca yetkili).
   */
  message: ['read', 'resend', 'settings'],
  /** 22.12.2026: panelden müşterilere duyuru gönderme, gönderim geçmişi ve okundu sayıları (Yetkili + Ofis). */
  announcement: ['manage'],
  /**
   * 22.12.2026: müşteri mesajları. read: tüm konuşmalar (gelen kutusu, cari kartı); reply: yanıt, iç not, "Çözüldü"
   * (read yoksa yalnız kendisine yazılan / atanan / bakım-arıza teknisyeni olduğu binadaki "Teknik" konuşmalar);
   * manage: konuşmayı bir personele atama.
   */
  conversation: ['read', 'reply', 'manage'],
  /**
   * Aşama 12 (personel). staff: read — personel kartı (hassas alanlar hariç); manage — kart, izin açılışı, belgeler,
   * ayrılış; sensitive — doğum tarihi ve acil durum kişisi.
   */
  staff: ['read', 'manage', 'sensitive'],
  /** request: kendi izin talebi; read: tüm izinler ve izin listesi; approve: onay/ret, nöbet devri. */
  leave: ['request', 'read', 'approve'],
  /** record: kendi giriş-çıkışı; read: puantaj; manage: düzeltme, tahmini çıkış onayı, ay kilidi. */
  attendance: ['record', 'read', 'manage'],
  /** request: kendi avans talebi; manage: onay, ödeme, maaştan düşme, personel hesabı. */
  advance: ['request', 'manage'],
  /** submit: kendi harcaması; approve: onay/ret, iade. */
  expense: ['submit', 'approve'],
  /** read: demirbaş ve zimmet listesi; manage: kart, değer (iç bilgi), teslim/iade. */
  asset: ['read', 'manage'],
  /** read_own: kendi sayıları + isimsiz firma ortalaması; read: herkesin sayıları. */
  performance: ['read_own', 'read'],
  /**
   * Aşama 13 (raporlar). read: Raporlar menüsü (ayrıca ilgili modül izni gerekir); dashboard: yönetim paneli, panel PDF'i,
   * haftalık özet e-postası; export: Excel'e aktarma (ilgili liste izniyle birlikte); export_contact: Excel'de müşteri
   * telefon/e-posta sütunları; profit: kârlılık raporu; audit_exports: indirme geçmişi.
   */
  report: ['read', 'dashboard', 'export', 'export_contact', 'profit', 'audit_exports'],
  /** Aşama 14: unprocessed — sahadan gelen ama sunucunun kabul etmediği kayıtları ("İşlenemeyen saha kayıtları") görme ve çözme. */
  field: ['unprocessed'],
  /**
   * Aşama 15: backup — "Yedekler" sayfası, yedek listesi ve yedeğe geri dönüş. Yedek tüm sunucuyu kapsadığı için yalnız
   * ana firmada etkilidir (sunucu başka firmada bu izni etkin izinlerden çıkarır). Hazır rollerden yalnız yetkilide var.
   * diagnose (21.12.2026): Ayarlar > "Sorunları tara" — firmanın verisinde tutarlılık ve bildirim kontrolleri, güvenli
   * düzeltmeler. Her firmada geçerlidir; sunucu bölümü ayrıca `system.backup` ister. Hazır rollerden yalnız yetkilide var.
   */
  system: ['backup', 'diagnose'],
} as const;

type Catalog = typeof PERMISSION_CATALOG;
export type PermissionModule = keyof Catalog;
export type Permission = {
  [M in PermissionModule]: `${M}.${Catalog[M][number]}`;
}[PermissionModule];

export const ALL_PERMISSIONS: Permission[] = (Object.keys(PERMISSION_CATALOG) as PermissionModule[]).flatMap(
  (m) => PERMISSION_CATALOG[m].map((a) => `${m}.${a}` as Permission),
);

/**
 * Aşama 15: platform (sunucu) izinleri. Firma sahibine kendiliğinden verilmiş sayılmaz; sunucu yalnız ana firmada
 * etkin izinlere ekler. Arayüz bu izinlerde yalnız sunucunun döndürdüğü izin listesine bakar.
 */
export const PLATFORM_PERMISSIONS: Permission[] = ['system.backup'];
export const isPlatformPermission = (p: string) => (PLATFORM_PERMISSIONS as string[]).includes(p);

/**
 * Müşteri tarafı (bina yöneticisi, görevli, sakin) kişilerin sahip olabileceği izinler: portal.* (ofisin
 * `portal.manage` izni hariç). Yalnız müşteri tarafı rolü olan kişide sunucu diğer izinleri yok sayar; rol ekranında
 * müşteri rolüne yanlışlıkla personel izni verilse bile personel uçları açılmaz (gizlilik turu, 19.12.2026).
 */
export const CUSTOMER_SIDE_PERMISSIONS: Permission[] = PERMISSION_CATALOG.portal
  .filter((a) => a !== 'manage')
  .map((a) => `portal.${a}` as Permission);
export const isCustomerSidePermission = (p: string) => (CUSTOMER_SIDE_PERMISSIONS as string[]).includes(p);

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}

/** Rol atamasının hangi kayıtlarda geçerli olduğu. */
export const SCOPE_TYPES = ['TENANT', 'ASSIGNED', 'CUSTOMER', 'BUILDING'] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const ROLE_SIDES = ['COMPANY', 'CUSTOMER'] as const;
export type RoleSide = (typeof ROLE_SIDES)[number];

/** Hazır rol şablonları (seed). Firmalar kopyalayıp değiştirebilir. */
export const SYSTEM_ROLE_TEMPLATES: {
  key: string;
  side: RoleSide;
  web: boolean;
  mobile: boolean;
  permissions: Permission[] | 'ALL';
}[] = [
  { key: 'owner', side: 'COMPANY', web: true, mobile: true, permissions: 'ALL' },
  {
    key: 'office',
    side: 'COMPANY',
    web: true,
    mobile: true,
    permissions: [
      'user.read',
      'role.read',
      'settings.read',
      'customer.read',
      'customer.create',
      'customer.update',
      'contact.read',
      'contact.manage',
      'call.read',
      'call.manage',
      'task.read',
      'task.manage',
      'building.read',
      'building.create',
      'building.update',
      'elevator.read',
      'elevator.create',
      'elevator.update',
      'elevator.print_label',
      'elevator.assign_technician',
      'oncall.read',
      'oncall.manage',
      'maintenance.read',
      'maintenance.manage',
      'fault.read',
      'fault.open',
      'fault.assign',
      'fault.manage',
      'portal.manage',
      'stock.read',
      'stock.move',
      'stock.count',
      'quote.read',
      'quote.create',
      'quote.send',
      'quote.record_decision',
      'contract.read',
      'contract.manage',
      'contract.import',
      'workorder.read',
      'workorder.manage',
      'workorder.deliver',
      'inspection.read',
      'inspection.manage',
      'account.read',
      'account.manage',
      'account.export',
      'payment.read',
      'payment.collect',
      'payment.manage',
      'message.read',
      'message.resend',
      'announcement.manage',
      'conversation.read',
      'conversation.reply',
      'conversation.manage',
      'staff.read',
      'leave.request',
      'leave.read',
      'attendance.record',
      'attendance.read',
      'advance.request',
      'expense.approve',
      'asset.read',
      'asset.manage',
      'report.read',
      'report.export',
      'field.unprocessed',
    ],
  },
  {
    key: 'technician',
    side: 'COMPANY',
    web: true,
    mobile: true,
    permissions: ['customer.read', 'building.read', 'elevator.read', 'oncall.read', 'maintenance.perform', 'fault.open', 'fault.claim', 'fault.request_parts', 'stock.read_own', 'workorder.perform', 'inspection.read', 'inspection.record', 'payment.collect', 'leave.request', 'attendance.record', 'advance.request', 'expense.submit', 'performance.read_own', 'task.read', 'conversation.reply'],
  },
  // 19.12.2026 kullanıcı denemesi: depo ve satın almaya bakan ofis çalışanı için hazır rol. Cari, teklif, tahsilat yok.
  {
    key: 'warehouse',
    side: 'COMPANY',
    web: true,
    mobile: true,
    // 24.12.2026 denetim (urun-15): iş emirlerini görür, yalnız malzeme sevk/iade eder; onaylı parça taleplerini fiyatsız görür (stock.move).
    permissions: ['stock.read', 'stock.manage', 'stock.move', 'stock.count', 'stock.view_cost', 'workorder.read', 'workorder.dispatch', 'report.read', 'report.export', 'leave.request', 'attendance.record', 'advance.request', 'expense.submit', 'performance.read_own'],
  },
  { key: 'building_manager', side: 'CUSTOMER', web: true, mobile: true, permissions: ['portal.read', 'portal.report', 'portal.approve', 'portal.quote', 'portal.workorder', 'portal.inspection', 'portal.account', 'portal.pay', 'portal.report_monthly', 'portal.message'] },
  // 19.12.2026 Cenk: görevli ve sakin ekstreyi görür (bina ayarı açık ve cari tek binalıysa; ödeme yapmaz).
  { key: 'building_staff', side: 'CUSTOMER', web: true, mobile: true, permissions: ['portal.read', 'portal.report', 'portal.message'] },
  { key: 'resident', side: 'CUSTOMER', web: true, mobile: true, permissions: ['portal.read', 'portal.report', 'portal.account', 'portal.message'] },
];

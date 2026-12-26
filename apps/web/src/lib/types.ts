import type { CustomerContactRole, Locale, Permission, QuickMenuConfig, QuickPageKey, RoleSide, ScopeType } from '@artlift/shared';

export type RoleRef = { id: string; name: string; side: RoleSide; systemKey?: string | null };

export type Me = {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
    locale: Locale;
    /** 22.12.2026: profil fotoğrafı (yoksa baş harfler). */
    photoFileId?: string | null;
    /** 23.12.2026: Hızlı oluştur menüsünün kişisel düzeni (null = varsayılan). */
    quickMenu?: QuickMenuConfig | null;
    /** Telefon menüsündeki "Sık kullandıklarım"; null = başlangıç listesi. */
    menuFavorites?: QuickPageKey[] | null;
    totpEnabled: boolean;
    mustChangePassword: boolean;
    version: number;
  };
  roles: RoleRef[];
  permissions: Permission[];
  isOwner: boolean;
  twoFactorSetupRequired: boolean;
  /** Denetim guvenlik-18: kalan tek kullanımlık yedek kod sayısı (iki adımlı doğrulama açıksa). */
  twoFactorRecoveryCodesLeft?: number;
  /** Ar-Ge tur 8: ASSIGNED = teknisyen kapsamı (cari/asansör listesi yerine QR ve arama). */
  dataScope?: 'TENANT' | 'ASSIGNED';
  /** 20.12: yalnız kurucuda true ("Kullanıcı gözüyle bak"). */
  canViewAs?: boolean;
  /** Kurucu başka kişinin gözüyle bakıyorsa gerçek kişi; user/roles/permissions bakılan kişinindir. */
  viewAs?: { realUser: { id: string; firstName: string; lastName: string } } | null;
  tenant: { name: string; primaryColor: string; logoUrl: string | null; /** Firma telefonu/e-postası (Ayarlar); müşteri tarafındaki "Firmayı ara" için. */ phone?: string | null; /** Ar-Ge tur 7: şu an aranacak numara (mesai dışında nöbet hattı). */ callPhone?: string | null; outOfHours?: boolean; email?: string | null };
};

export type UserStatus = 'ACTIVE' | 'PENDING' | 'INACTIVE';

export type User = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  locale: Locale;
  photoFileId?: string | null;
  status: UserStatus;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  version: number;
  roleAssignments: { id: string; scopeType: ScopeType; scopeId: string | null; role: RoleRef }[];
  permissionOverrides: { permission: Permission; effect: 'GRANT' | 'REVOKE' }[];
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type Role = {
  id: string;
  name: string;
  description: string;
  side: RoleSide;
  systemKey: string | null;
  locked: boolean;
  webAccess: boolean;
  mobileAccess: boolean;
  archivedAt: string | null;
  userCount: number;
  permissions: Permission[];
  version: number;
};

export type SessionRow = {
  id: string;
  userAgent: string | null;
  ip: string | null;
  client: string;
  lastUsedAt: string;
  createdAt: string;
  current?: boolean;
};

export type AuditRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userName: string | null;
  ip: string | null;
  createdAt: string;
  before: unknown;
  after: unknown;
};

export type Branding = { name: string; primaryColor: string; logoUrl: string | null; defaultLocale: Locale; phone?: string | null; address?: string | null };

export type TenantSettingsView = {
  companyName: string;
  phone: string;
  nightPhone: string;
  email: string;
  address: string;
  taxOffice: string;
  taxNumber: string;
  primaryColor: string;
  defaultLocale: Locale;
  twoFactorRequiredRoleIds: string[];
  /** Denetim guvenlik-02: portal kaydında telefona doğrulama kodu (varsayılan kapalı). */
  portalRegisterPhoneCode?: boolean;
  /** Denetim guvenlik-07: kişisel veri saklama süreleri (ay; 0 = süresiz). */
  /** Denetim urun-27: Liftdesk aktarım araçları görünsün mü (varsayılan kapalı). */
  showLiftdeskTools?: boolean;
  retentionSessionMonths?: number;
  retentionMessageMonths?: number;
  retentionNotificationMonths?: number;
  logoFileId: string | null;
};

// ---- Aşama 1: Cari > Bina > Asansör
export type CustomerType = 'CORPORATE' | 'INDIVIDUAL';

export type Customer = {
  id: string;
  /** guvenlik-04: kendi işi olmayan caride iletişim/vergi alanları boş döner. */
  limited?: boolean;
  /** Yalnız listede ve cari hesabı görebilen role gelir (ekran-masaustu-saha-05). */
  balance?: string;
  type: CustomerType;
  name: string;
  code: string | null;
  contactName: string | null;
  /** Kişi rehberi (20.12.2026): yetkili rehberdeki kişi ve sıfatı */
  contactId?: string | null;
  contactRole?: CustomerContactRole | null;
  contact?: { id: string; name: string; phone: string | null; email: string | null; archivedAt: string | null } | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  district: string | null;
  address: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  smsEnabled: boolean;
  emailEnabled: boolean;
  eInvoice: boolean;
  addVat: boolean;
  /** Aşama 10: bakım borcunda varsayılan tevkifat (onda kaç) ve vade günü */
  defaultWithholdingTenths: number;
  paymentTermDays: number;
  openingDate: string | null;
  /** Pasife alınmış (bakiyesi olan cari arşivlenmez, pasife alınır) */
  deactivatedAt: string | null;
  notes: string | null;
  /** Aday cari (PROSPECT) teklif alabilir; bakım, portal ve QR'a girmez. */
  status: 'ACTIVE' | 'PROSPECT';
  /** Yönetim şirketi (26.12.2026): yönettiği binalar ona bağlı carilerdir; `parent` bu cariyi yöneten şirket. */
  isManagementCompany?: boolean;
  parentCustomerId?: string | null;
  parent?: { id: string; name: string } | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  buildingCount: number;
  elevatorCount: number;
};

export type Building = {
  id: string;
  customerId: string;
  name: string;
  region: string | null;
  city: string | null;
  district: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  managerName: string | null;
  managerPhone: string | null;
  /** Kişi rehberi (20.12.2026): yönetici rehberdeki kişi */
  managerContactId?: string | null;
  /** Aşama 11: müşteri e-postaları önce buraya gider */
  managerEmail?: string | null;
  residentsSeeBalance?: boolean;
  notes: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  customer: { id: string; name: string; code: string | null; archivedAt: string | null };
  elevatorCount?: number;
};

export type StaffRef = { id: string; firstName: string; lastName: string; photoFileId?: string | null };

export type Elevator = {
  id: string;
  buildingId: string;
  runState: 'WORKING' | 'WAITING_PARTS' | 'NOT_WORKING';
  code: string;
  name: string;
  type: string;
  identityNo: string | null;
  brand: string | null;
  installYear: number | null;
  capacityKg: number | null;
  stopCount: number | null;
  installerCompany: string | null;
  labelColor: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE';
  labelDate: string | null;
  labelValidUntil: string | null;
  /** Sarı/kırmızıda kusur giderme son tarihi (en son onaylı denetim kaydından). */
  labelFixDeadline?: string | null;
  detectionReportDone: boolean;
  warrantyStatus: 'UNKNOWN' | 'IN_WARRANTY' | 'OUT_OF_WARRANTY';
  warrantyUntil: string | null;
  /** Ar-Ge tur 11: montaj teslim tarihi ve sunucunun hesapladığı garanti durumu */
  handoverDate: string | null;
  warranty?: { active: boolean; until: string | null; daysLeft: number | null };
  /** Aşama 8 */
  driveType: 'HYDRAULIC' | 'TRACTION_MR' | 'TRACTION_MRL' | null;
  lifecycle: 'ACTIVE' | 'INSTALLING';
  lastRevisionAt: string | null;
  lastRevisionWorkOrderId: string | null;
  maintenanceTechnicianId: string | null;
  maintenanceDay?: number | null;
  faultTechnicianId: string | null;
  notes: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  maintenanceTechnician: StaffRef | null;
  faultTechnician: StaffRef | null;
  building: {
    id: string;
    name: string;
    region: string | null;
    address: string | null;
    district: string | null;
    city: string | null;
    latitude: number | null;
    longitude: number | null;
    archivedAt: string | null;
    customer: { id: string; name: string; code: string | null };
  };
};

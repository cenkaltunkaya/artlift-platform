import type { Locale, Permission, RoleSide, ScopeType } from '@artlift/shared';

export type RoleRef = { id: string; name: string; side: RoleSide; systemKey?: string | null };

export type Me = {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
    locale: Locale;
    totpEnabled: boolean;
    mustChangePassword: boolean;
    version: number;
  };
  roles: RoleRef[];
  permissions: Permission[];
  isOwner: boolean;
  twoFactorSetupRequired: boolean;
  tenant: { name: string; primaryColor: string; logoUrl: string | null };
};

export type UserStatus = 'ACTIVE' | 'PENDING' | 'INACTIVE';

export type User = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  locale: Locale;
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

export type Branding = { name: string; primaryColor: string; logoUrl: string | null; defaultLocale: Locale };

export type TenantSettingsView = {
  companyName: string;
  phone: string;
  email: string;
  address: string;
  taxOffice: string;
  taxNumber: string;
  primaryColor: string;
  defaultLocale: Locale;
  twoFactorRequiredRoleIds: string[];
  logoFileId: string | null;
};

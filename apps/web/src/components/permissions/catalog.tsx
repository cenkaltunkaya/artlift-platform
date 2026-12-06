'use client';
import { PERMISSION_CATALOG, type Permission, type PermissionModule } from '@artlift/shared';
import { useTranslations } from 'next-intl';

export const MODULES = Object.keys(PERMISSION_CATALOG) as PermissionModule[];
export const permissionsOf = (m: PermissionModule) => PERMISSION_CATALOG[m].map((a) => `${m}.${a}` as Permission);

export function usePermissionLabel() {
  const t = useTranslations('permissions');
  return {
    module: (m: PermissionModule) => t(`${m}._title`),
    permission: (p: Permission) => t(p),
  };
}

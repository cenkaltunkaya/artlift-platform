'use client';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import type { UserStatus } from '@/lib/types';

export function UserStatusBadge({ status }: { status: UserStatus }) {
  const t = useTranslations('users.status');
  const tone = status === 'ACTIVE' ? 'success' : status === 'PENDING' ? 'warning' : 'neutral';
  return <Badge tone={tone}>{t(status)}</Badge>;
}

'use client';
import { useQuery } from '@tanstack/react-query';
import { Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BackLink } from '@/components/registry/back-link';
import { AccountView } from '@/components/staff/account';
import { PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import type { StaffAccount } from '@/lib/staff';

/** Hesabım: avans borcum, iade bekleyen harcamalarım, kasamdaki tahsilat parası. */
export default function MyAccountPage() {
  const t = useTranslations('hr.account');
  const tm = useTranslations('hr.me');
  const me = useMe();
  const q = useQuery({ queryKey: ['staff-account', 'me'], queryFn: () => api<StaffAccount>('/me/account') });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<Wallet />} title={t('mineTitle')} description={t('mineHint')} />
      <AccountView account={q.data} userId={me.user.id} />
    </div>
  );
}

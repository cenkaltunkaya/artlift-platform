'use client';
import { UserCheck } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { CustomerUserList } from '@/components/portal/user-list';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { CustomerUser } from '@/lib/portal';

/** Bina yöneticisi: kendi binasındaki görevli ve sakin kayıtlarını onaylar. */
export default function PortalApprovalsPage() {
  const t = useTranslations('portalUsers');
  const key = ['portal', 'approvals'];
  const q = useQuery({ queryKey: key, queryFn: () => api<CustomerUser[]>('/portal/approvals') });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<UserCheck />} title={t('approvalsTitle')} description={t('approvalsText')} />
      <Card>{q.data ? <CustomerUserList users={q.data} queryKey={key} /> : <Skeleton className="m-5 h-32" />}</Card>
    </div>
  );
}

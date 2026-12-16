'use client';
import { useQuery } from '@tanstack/react-query';
import { PackageCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BackLink } from '@/components/registry/back-link';
import { AssignmentRows } from '@/components/staff/assignments';
import { Alert, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { Assignment } from '@/lib/staff';

type Mine = { open: Assignment[]; history: Assignment[]; pendingSignature: number };

/** Zimmetlerim: üzerimdeki demirbaşlar ve tutanaklar (değer bilgisi yok). */
export default function MyAssetsPage() {
  const t = useTranslations('hr.asset');
  const tm = useTranslations('hr.me');
  const q = useQuery({ queryKey: ['assets', 'mine'], queryFn: () => api<Mine>('/me/assets') });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<PackageCheck />} title={t('mineTitle')} />
      {q.data && q.data.pendingSignature > 0 && (
        <Alert tone="warning">{t('pendingAlert', { count: q.data.pendingSignature })}</Alert>
      )}
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <Card>
            <CardHeader title={t('onMe')} />
            <AssignmentRows items={q.data?.open ?? []} canSign onChanged={() => void q.refetch()} />
          </Card>
          {!!q.data?.history.length && (
            <Card>
              <CardHeader title={t('history')} />
              <AssignmentRows items={q.data.history} onChanged={() => void q.refetch()} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}

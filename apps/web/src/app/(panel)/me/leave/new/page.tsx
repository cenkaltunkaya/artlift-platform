'use client';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { BackLink } from '@/components/registry/back-link';
import { LeaveForm } from '@/components/staff/leave';
import { Card, PageHeader } from '@/components/ui/misc';

export default function NewLeavePage() {
  const t = useTranslations('hr.leave');
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me/leave">{t('mineTitle')}</BackLink>
      </div>
      <PageHeader icon={<CalendarPlus />} title={t('request')} description={t('requestHint')} />
      <Card className="p-4">
        <LeaveForm
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ['leave'] });
            router.replace('/me/leave');
          }}
          onQueued={() => router.replace('/me/leave')}
        />
      </Card>
    </div>
  );
}

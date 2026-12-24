'use client';
import { LIST_CAP } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BackLink } from '@/components/registry/back-link';
import { AdvanceForm } from '@/components/staff/advance';
import { AdvanceRows } from '@/components/staff/lists';
import { Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { Advance } from '@/lib/staff';

/** Avans iste + avanslarım. */import { PendingActionList } from '@/components/offline-hint';

export default function MyAdvancesPage() {
  const t = useTranslations('hr.advance');
  const tm = useTranslations('hr.me');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['advances', 'mine'], queryFn: () => api<Advance[]>(`/advances?limit=${LIST_CAP.myAdvances}`) });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<HandCoins />} title={t('mineTitle')} description={t('mineHint')} />
      <Card>
        <CardHeader title={t('request')} />
        <div className="p-4">
          <AdvanceForm onDone={() => void qc.invalidateQueries({ queryKey: ['advances'] })} onQueued={() => undefined} />
        </div>
      </Card>
      <Card>
        <CardHeader title={t('mine')} />
        <PendingActionList kinds={['advance']} className="p-4 pb-0" />
        <AdvanceRows items={q.data} loading={q.isLoading} />
        <ListCapNote count={q.data?.length} cap={LIST_CAP.myAdvances} />
      </Card>
    </div>
  );
}

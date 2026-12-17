'use client';
import { useQuery } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { MonthPicker } from '@/components/staff/parts';
import { TimesheetView } from '@/components/staff/timesheet';
import { PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import { thisMonth, type Timesheet } from '@/lib/staff';

/** Puantajım: kendi giriş-çıkışlarım; yanlış kayıt için "düzeltme iste". */
export default function MyTimesheetPage() {
  const t = useTranslations('hr.timesheet');
  const tm = useTranslations('hr.me');
  const me = useMe();
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({
    queryKey: ['attendance', 'timesheet', 'me', month],
    queryFn: () => api<Timesheet>(`/me/timesheet?month=${month}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader
        icon={<Clock />}
        title={t('mineTitle')}
        description={t('mineHint')}
        actions={<MonthPicker month={month} onChange={setMonth} />}
      />
      <TimesheetView ts={q.data} userId={me.user.id} self onChanged={() => void q.refetch()} />
    </div>
  );
}

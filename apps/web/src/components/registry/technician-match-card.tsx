'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';

type Row = { name: string; maintenance: number; fault: number; suggestedUserId: string | null };

function MatchRow({ row, staff, onDone }: { row: Row; staff: StaffRef[]; onDone: () => void }) {
  const t = useTranslations('importer.match');
  const errorText = useErrorText();
  const [userId, setUserId] = useState(row.suggestedUserId ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await post<{ maintenance: number; fault: number }>('/elevators/match-technician', { name: row.name, userId });
      toast.success(t('done', { name: row.name, count: r.maintenance + r.fault }));
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{row.name}</span>
        <span className="block text-[0.8125rem] text-muted">{t('counts', { maintenance: row.maintenance, fault: row.fault })}</span>
      </span>
      <div className="flex gap-2">
        <Select aria-label={t('person', { name: row.name })} value={userId} onChange={(e) => setUserId(e.target.value)} className="h-9 w-auto! max-w-60 min-w-44 text-sm">
          <option value="">{t('choose')}</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {fullName(s)}
            </option>
          ))}
        </Select>
        <Button size="sm" disabled={!userId} loading={busy} onClick={save}>
          {t('submit')}
        </Button>
      </div>
    </li>
  );
}

/** Liftdesk'ten gelen ama sistemde karşılığı olmayan bakım/arıza personeli adları. */
export function TechnicianMatchCard() {
  const t = useTranslations('importer.match');
  const can = useCan();
  const qc = useQueryClient();
  const enabled = can('elevator.assign_technician');
  const rows = useQuery({ queryKey: ['imported-technicians'], queryFn: () => api<Row[]>('/elevators/imported-technicians'), enabled });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), enabled, staleTime: 60_000 });
  if (!enabled || !rows.data?.length) return null;
  return (
    <Card>
      <CardHeader
        icon={<UserCheck />}
        title={
          <span className="flex items-center gap-2">
            <UserCheck className="size-4.5 text-brand" aria-hidden />
            {t('title')}
          </span>
        }
        description={t.rich('description', { link: (c) => <Link href="/users/new" className="text-brand underline-offset-2 hover:underline">{c}</Link> })}
      />
      <ul className="divide-y divide-line border-t border-line">
        {rows.data.map((r) => (
          <MatchRow
            key={`${r.name}:${r.suggestedUserId ?? ''}`}
            row={r}
            staff={staff.data ?? []}
            onDone={() => {
              void qc.invalidateQueries({ queryKey: ['imported-technicians'] });
              void qc.invalidateQueries({ queryKey: ['elevators'] });
            }}
          />
        ))}
      </ul>
    </Card>
  );
}

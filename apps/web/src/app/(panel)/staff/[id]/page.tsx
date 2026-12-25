'use client';
import { LIST_CAP, type PerformancePeriod } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { AccountView } from '@/components/staff/account';
import { AdvanceForm } from '@/components/staff/advance';
import { AssignmentRows } from '@/components/staff/assignments';
import { LeaveTab, OffboardingTab, ProfileTab, StaffWorkHoursCard } from '@/components/staff/card-tabs';
import { DocumentDialog, DocumentRows } from '@/components/staff/documents';
import { AdvanceRows, ExpenseRows } from '@/components/staff/lists';
import { MonthPicker, Tabs } from '@/components/staff/parts';
import { MetricsView, PeriodPicker, RecordsDialog } from '@/components/staff/performance';
import { TimesheetView } from '@/components/staff/timesheet';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { UserAccount } from '@/components/users/user-account';
import { api } from '@/lib/api';
import { Avatar } from '@/components/ui/avatar';
import { formatPhone, fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  thisMonth,
  type Advance,
  type Assignment,
  type Expense,
  type PerformanceUser,
  type StaffAccount,
  type StaffCard,
  type StaffDocument,
  type Timesheet,
} from '@/lib/staff';

const TABS = [
  'general',
  'login',
  'leave',
  'timesheet',
  'account',
  'expenses',
  'assets',
  'documents',
  'performance',
  'offboarding',
] as const;
type Tab = (typeof TABS)[number];

function TimesheetTab({ userId }: { userId: string }) {
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({
    queryKey: ['attendance', 'timesheet', userId, month],
    queryFn: () => api<Timesheet>(`/attendance/timesheet?month=${month}&userId=${userId}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      <TimesheetView ts={q.data} userId={userId} onChanged={() => void q.refetch()} />
    </div>
  );
}

function AccountTab({ userId }: { userId: string }) {
  const t = useTranslations('hr.advance');
  const can = useCan();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const account = useQuery({
    queryKey: ['staff-account', userId],
    queryFn: () => api<StaffAccount>(`/staff-accounts/${userId}`),
  });
  const advances = useQuery({
    queryKey: ['advances', 'user', userId, 'all'],
    queryFn: () => api<Advance[]>(`/advances?userId=${userId}`),
    enabled: can('advance.manage'),
  });
  return (
    <div className="flex flex-col gap-4">
      <AccountView account={account.data} userId={userId} onChanged={() => void account.refetch()} />
      {can('advance.manage') && (
        <Card>
          <CardHeader
            title={t('listTitle')}
            actions={
              <Button size="sm" onClick={() => setOpen(true)}>
                <HandCoins className="size-4" aria-hidden />
                {t('onBehalf')}
              </Button>
            }
          />
          <AdvanceRows items={advances.data} loading={advances.isLoading} />
          <ListCapNote count={advances.data?.length} cap={LIST_CAP.advances} />
        </Card>
      )}
      <Dialog open={open} onOpenChange={setOpen} title={t('onBehalf')}>
        <AdvanceForm
          userId={userId}
          onDone={() => {
            setOpen(false);
            void qc.invalidateQueries({ queryKey: ['advances'] });
          }}
        />
      </Dialog>
    </div>
  );
}

function PerformanceTab({ userId }: { userId: string }) {
  const [period, setPeriod] = useState<PerformancePeriod>('MONTH');
  const [month, setMonth] = useState(thisMonth);
  const [metric, setMetric] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['performance', userId, period, month],
    queryFn: () => api<PerformanceUser>(`/performance/${userId}?period=${period}&month=${month}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <PeriodPicker period={period} onChange={setPeriod} />
        <MonthPicker month={month} onChange={setMonth} />
      </div>
      {q.data ? (
        <MetricsView metrics={q.data.metrics} context={q.data.context} onOpen={setMetric} />
      ) : (
        <Skeleton className="h-96" />
      )}
      <RecordsDialog
        userId={userId}
        metric={metric}
        period={period}
        month={month}
        office
        onClose={() => setMetric(null)}
      />
    </div>
  );
}

function Card_({ id }: { id: string }) {
  const t = useTranslations('hr.staff');
  const tt = useTranslations('hr.staff.tab');
  const can = useCan();
  const params = useSearchParams();
  const initial = (params.get('tab') as Tab | null) ?? 'general';
  const [picked, setTab] = useState<Tab>(TABS.includes(initial) ? initial : 'general');
  const [docOpen, setDocOpen] = useState(false);
  const card = useQuery({
    queryKey: ['staff', id],
    queryFn: () => api<StaffCard>(`/staff/${id}`),
    retry: false,
  });
  const show: Record<Tab, boolean> = {
    general: true,
    login: can('user.read'),
    leave: can('leave.read') || can('leave.approve') || can('staff.manage'),
    timesheet: can('attendance.read') || can('attendance.manage'),
    account: can('advance.manage') || can('expense.approve'),
    expenses: can('expense.approve'),
    assets: can('asset.read'),
    documents: true,
    performance: can('performance.read'),
    offboarding: can('staff.manage'),
  };
  const tabs = TABS.filter((x) => show[x]);
  // Bağlantıyla gelen sekme kişinin yetkisinde yoksa Bilgiler açılır (boş sayfa kalmasın).
  const tab = show[picked] ? picked : 'general';
  const expenses = useQuery({
    queryKey: ['expenses', 'user', id],
    queryFn: () => api<{ items: Expense[] }>(`/expenses?userId=${id}&limit=${LIST_CAP.advances}`),
    enabled: tab === 'expenses',
  });
  const assignments = useQuery({
    queryKey: ['asset-assignments', 'user', id],
    queryFn: () => api<Assignment[]>(`/asset-assignments?userId=${id}`),
    enabled: tab === 'assets',
  });
  const docs = useQuery({
    queryKey: ['staff-documents', id],
    queryFn: () => api<StaffDocument[]>(`/staff/${id}/documents`),
    enabled: tab === 'documents',
  });

  if (card.isLoading) return <Skeleton className="h-96" />;
  if (!card.data) return <EmptyState title={t('notFound')} />;
  const c = card.data;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <BackLink href="/staff">{t('title')}</BackLink>
        <div className="flex flex-wrap items-center gap-4">
          <Avatar user={c.user} size="xl" tone="brand" />
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-2 title-record">
              {fullName(c.user)}
              {c.onLeaveToday && <Badge tone="warning">{t('onLeaveBadge')}</Badge>}
              {c.user.archivedAt && <Badge>{t('archived')}</Badge>}
              {c.expiredDocuments > 0 && (
                <Badge tone="danger">{t('expiredBadge', { count: c.expiredDocuments })}</Badge>
              )}
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              {c.profile?.jobTitle ? `${c.profile.jobTitle} · ` : ''}
              <span className="ltr-nums">{formatPhone(c.user.phone)}</span> ·{' '}
              {t('leaveLeft', { days: c.leaveBalance })}
            </p>
          </div>
        </div>
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} label={t('tabs')} text={(x) => tt(x)} />
      <div role="tabpanel">
        {tab === 'general' && (
          <>
            <ProfileTab key={c.profile?.version ?? 0} card={c} onSaved={() => void card.refetch()} />
            <StaffWorkHoursCard key={`${c.user.workStart}-${c.user.workEnd}`} card={c} onSaved={() => void card.refetch()} />
          </>
        )}
        {tab === 'login' && <UserAccount id={id} embedded onChanged={() => void card.refetch()} />}
        {tab === 'leave' && <LeaveTab userId={id} />}
        {tab === 'timesheet' && <TimesheetTab userId={id} />}
        {tab === 'account' && <AccountTab userId={id} />}
        {tab === 'expenses' && (
          <Card>
            <ExpenseRows items={expenses.data?.items} loading={expenses.isLoading} />
            <ListCapNote count={expenses.data?.items.length} cap={LIST_CAP.advances} />
          </Card>
        )}
        {tab === 'assets' && (
          <Card>
            {assignments.data ? (
              <AssignmentRows
                items={assignments.data}
                canSign={can('asset.manage')}
                canReturn={can('asset.manage')}
                onChanged={() => void assignments.refetch()}
              />
            ) : (
              <Skeleton className="m-4 h-24" />
            )}
          </Card>
        )}
        {tab === 'documents' && (
          <Card>
            <CardHeader
              title={t('tab.documents')}
              actions={
                can('staff.manage') && (
                  <Button size="sm" onClick={() => setDocOpen(true)}>
                    <Plus className="size-4" aria-hidden />
                    {t('addDocument')}
                  </Button>
                )
              }
            />
            {docs.data ? <DocumentRows items={docs.data} /> : <Skeleton className="m-4 h-24" />}
          </Card>
        )}
        {tab === 'performance' && <PerformanceTab userId={id} />}
        {tab === 'offboarding' && <OffboardingTab userId={id} archived={!!c.user.archivedAt} />}
      </div>
      {docOpen && (
        <DocumentDialog userId={id} open onOpenChange={setDocOpen} onDone={() => void docs.refetch()} />
      )}
    </div>
  );
}

/** Personel kartı: sekmeler kişinin yetkisine göre görünür (asıl denetim sunucuda). */
export default function StaffCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <Card_ id={id} />
    </Suspense>
  );
}

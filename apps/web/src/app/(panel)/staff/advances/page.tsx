'use client';
import { useQuery } from '@tanstack/react-query';
import { CheckCheck, HandCoins } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { AdvanceRows } from '@/components/staff/lists';
import { MonthPicker, Tabs, useMonthLabel } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useQuoteFormat } from '@/lib/quotes';
import { thisMonth, type Advance, type AdvanceStatus, type Deductions } from '@/lib/staff';
import type { StaffRef } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';
import { AdvanceExpenseTabs } from '@/components/section-tabs';

const TABS = ['advances', 'deductions', 'accounts'] as const;
const STATUSES: (AdvanceStatus | '')[] = ['', 'REQUESTED', 'APPROVED', 'PAID', 'CLOSED', 'REJECTED'];

function DeductionsTab() {
  const t = useTranslations('hr.deductions');
  const f = useQuoteFormat();
  const monthLabel = useMonthLabel();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({
    queryKey: ['advances', 'deductions', month],
    queryFn: () => api<Deductions>(`/advances/deductions?month=${month}`),
  });
  const mark = (id: string, number: string, amount: string) =>
    confirm({
      title: t('markTitle', { number }),
      description: t('markText', { amount: f.money(amount), month: monthLabel(month) }),
      confirmLabel: t('mark'),
      run: async () => {
        try {
          await post(`/advances/${id}/deduct`, { month });
          toast.success(t('marked'));
          void q.refetch();
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{t('hint')}</p>
        <MonthPicker month={month} onChange={setMonth} max={null} />
      </div>
      <Card>
        {!q.data ? (
          <Skeleton className="m-4 h-32" />
        ) : !q.data.items.length ? (
          <EmptyState icon={<CheckCheck />} title={t('empty')} />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {q.data.items.map((i) => (
                <li key={i.advanceId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{i.user ? fullName(i.user) : ''}</span>
                    <span className="block text-[0.8125rem] text-muted">
                      <Link
                        href={`/advances/${i.advanceId}`}
                        className="font-mono text-brand hover:underline"
                      >
                        {i.number}
                      </Link>{' '}
                      · {t('outstanding', { amount: f.money(i.outstanding) })}
                    </span>
                  </span>
                  <span className="text-end">
                    <span className="block font-semibold tabular-nums">
                      {f.money(i.status === 'DONE' ? i.deducted : i.due)}
                    </span>
                    {i.status === 'DONE' ? (
                      <Badge tone="success">{t('done')}</Badge>
                    ) : (
                      <span className="text-xs text-muted">
                        {t('installment', { amount: f.money(i.installment) })}
                      </span>
                    )}
                  </span>
                  {i.status === 'PENDING' && (
                    <Button size="sm" onClick={() => mark(i.advanceId, i.number, i.due)}>
                      {t('mark')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex justify-between border-t border-line px-4 py-3 text-sm font-semibold">
              <span>{t('total')}</span>
              <span className="tabular-nums">{f.money(q.data.total)}</span>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function AccountsTab() {
  const t = useTranslations('hr.account');
  const f = useQuoteFormat();
  const q = useQuery({
    queryKey: ['staff-account', 'list'],
    queryFn: () =>
      api<{ user: StaffRef | null; advanceDebt: string; owedToStaff: string; balance: string }[]>(
        '/staff-accounts',
      ),
  });
  return (
    <Card>
      {!q.data ? (
        <Skeleton className="m-4 h-32" />
      ) : !q.data.length ? (
        <EmptyState title={t('empty')} />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((a) =>
            a.user ? (
              <li key={a.user.id}>
                <Link
                  href={`/staff/${a.user.id}?tab=account`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-canvas"
                >
                  <span className="min-w-0 flex-1 font-medium">{fullName(a.user)}</span>
                  <span className="text-[0.8125rem] text-muted">
                    {t('advanceDebtShort', { amount: f.money(a.advanceDebt) })}
                  </span>
                  <span className="text-[0.8125rem] text-muted">
                    {t('owedShort', { amount: f.money(a.owedToStaff) })}
                  </span>
                </Link>
              </li>
            ) : null,
          )}
        </ul>
      )}
    </Card>
  );
}

/** Avanslar, bu ay maaştan düşülecekler ve personel hesapları (advance.manage). */
export default function AdvancesPage() {
  const t = useTranslations('hr.advance');
  const ts = useTranslations('hr.advanceStatus');
  const tt = useTranslations('hr.advance.tab');
  const [tab, setTab] = useState<(typeof TABS)[number]>('advances');
  const [status, setStatus] = useState<AdvanceStatus | ''>('');
  const q = useQuery({
    queryKey: ['advances', 'list', status],
    queryFn: () => api<Advance[]>(`/advances?limit=300${status ? `&status=${status}` : ''}`),
    enabled: tab === 'advances',
  });
  return (
    <div className="flex flex-col gap-6">
      <AdvanceExpenseTabs />
      <PageHeader
        icon={<HandCoins />}
        title={t('listTitle')}
        description={t('listHint')}
        actions={<ExportButton reportKey="advances" query={status ? `status=${status}&limit=500` : 'limit=500'} />}
      />
      <Tabs tabs={TABS} value={tab} onChange={setTab} label={t('listTitle')} text={(x) => tt(x)} />
      {tab === 'advances' && (
        <Card>
          <div className="border-b border-line p-3">
            <Tabs
              tabs={STATUSES}
              value={status}
              onChange={setStatus}
              label={t('statusFilter')}
              text={(s) => (s ? ts(s) : t('all'))}
            />
          </div>
          <AdvanceRows items={q.data} loading={q.isLoading} showUser />
        </Card>
      )}
      {tab === 'deductions' && <DeductionsTab />}
      {tab === 'accounts' && <AccountsTab />}
    </div>
  );
}

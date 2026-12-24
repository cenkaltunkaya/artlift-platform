'use client';
import { EXPENSE_PAYMENT_SOURCES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ExpenseRows } from '@/components/staff/lists';
import { Tabs } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Card, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useQuoteFormat } from '@/lib/quotes';
import type { Expense, ExpenseStatus, PaymentSource } from '@/lib/staff';
import { ExportButton } from '@/components/reports/parts';
import { AdvanceExpenseTabs } from '@/components/section-tabs';

const STATUSES: (ExpenseStatus | '')[] = ['SUBMITTED', 'APPROVED', 'REJECTED', ''];
const PAGE = 200;
const MAX = 2000;
/** Toplamlar sunucuda süzgece uyan tüm kayıtlardan hesaplanır (ekrana gelen satırlardan değil). */
type ExpenseList = {
  items: Expense[];
  total: string;
  totals: { approved: string; submitted: string; rejected: string };
  count: number;
  hasMore: boolean;
};

/** Harcamalar (ofis): türe, kişiye, döneme, ödeme şekline göre süzülür. Resmi muhasebe kaydı BAYT'tadır. */
export default function ExpensesPage() {
  const t = useTranslations('hr.expense');
  const ts = useTranslations('hr.expenseStatus');
  const tp = useTranslations('staff.paymentSource');
  const f = useQuoteFormat();
  const [status, setStatus] = useState<ExpenseStatus | ''>('SUBMITTED');
  const [source, setSource] = useState<PaymentSource | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const tc = useTranslations('common');
  // "Daha fazla göster" süzgece bağlıdır: süzgeç değişince liste baştan başlar.
  const filterKey = [status, source, from, to].join('|');
  const [more, setMore] = useState({ key: filterKey, limit: PAGE });
  const limit = more.key === filterKey ? more.limit : PAGE;
  const q = useQuery({
    queryKey: ['expenses', 'list', status, source, from, to, limit],
    placeholderData: (prev) => prev,
    queryFn: () => {
      const p = new URLSearchParams({ limit: String(limit) });
      if (status) p.set('status', status);
      if (source) p.set('paymentSource', source);
      if (from) p.set('from', from);
      if (to) p.set('to', to);
      return api<ExpenseList>(`/expenses?${p}`);
    },
  });
  return (
    <div className="flex flex-col gap-6">
      <AdvanceExpenseTabs />
      <PageHeader
        icon={<ReceiptText />}
        title={t('listTitle')}
        description={t('listHint')}
        actions={
          <ExportButton
            reportKey="expenses"
            query={() => {
              const p = new URLSearchParams({ limit: '500' });
              if (status) p.set('status', status);
              if (source) p.set('paymentSource', source);
              if (from) p.set('from', from);
              if (to) p.set('to', to);
              return p;
            }}
          />
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3">
          <Tabs
            tabs={STATUSES}
            value={status}
            onChange={setStatus}
            label={t('statusFilter')}
            text={(s) => (s ? ts(s) : t('all'))}
          />
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label={t('paymentSource')}
              value={source}
              onChange={(e) => setSource(e.target.value as PaymentSource | '')}
              className="h-9 w-auto! text-sm"
            >
              <option value="">{t('allSources')}</option>
              {EXPENSE_PAYMENT_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {tp(s)}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              aria-label={t('from')}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-9 w-auto! text-sm"
            />
            <Input
              type="date"
              aria-label={t('to')}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-9 w-auto! text-sm"
            />
          </div>
        </div>
        <ExpenseRows items={q.data?.items} loading={q.isLoading} showUser />
        {q.data && q.data.items.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line px-4 py-3 text-sm" data-testid="expense-totals">
            {q.data.hasMore && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-muted">
                <span>{t('shownOf', { count: q.data.count, shown: q.data.items.length })}</span>
                {limit < MAX && (
                  <Button variant="secondary" size="sm" onClick={() => setMore({ key: filterKey, limit: Math.min(MAX, limit + PAGE) })} loading={q.isFetching}>
                    {tc('loadMore')}
                  </Button>
                )}
              </div>
            )}
            {(
              [
                ['totalApproved', q.data.totals.approved],
                ['totalSubmitted', q.data.totals.submitted],
              ] as const
            )
              .filter(([, v]) => Number(v) !== 0)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <span>{t(k)}</span>
                  <span className="tabular-nums">{f.money(v)}</span>
                </div>
              ))}
            <div className="flex justify-between font-semibold">
              <span>{t('total')}</span>
              <span className="tabular-nums">{f.money(q.data.total)}</span>
            </div>
            {Number(q.data.totals.rejected) !== 0 && (
              <div className="flex justify-between text-muted">
                <span>{t('totalRejected')}</span>
                <span className="tabular-nums">{f.money(q.data.totals.rejected)}</span>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

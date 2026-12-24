'use client';
import { LIST_CAP } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BackLink } from '@/components/registry/back-link';
import { ExpenseQueueBanner } from '@/components/staff/expense';
import { ExpenseRows } from '@/components/staff/lists';
import { LinkButton } from '@/components/ui/button';
import { Card, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { Expense } from '@/lib/staff';

/** Harcamalarım (yalnızca kendi kayıtları; sunucu başkasınınkini hiç döndürmez). */
export default function MyExpensesPage() {
  const t = useTranslations('hr.expense');
  const tm = useTranslations('hr.me');
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['expenses', 'mine'],
    queryFn: () => api<{ items: Expense[]; total: string }>(`/expenses?limit=${LIST_CAP.myExpenses}`),
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<ReceiptText />} title={t('mineTitle')} />
      <ExpenseQueueBanner onSent={() => void qc.invalidateQueries({ queryKey: ['expenses'] })} />
      <LinkButton href="/me/expenses/new" className="h-14 w-full text-base">
        <Plus className="size-5" aria-hidden />
        {t('newTitle')}
      </LinkButton>
      <Card>
        <ExpenseRows items={q.data?.items} loading={q.isLoading} />
        <ListCapNote count={q.data?.items.length} cap={LIST_CAP.myExpenses} />
      </Card>
    </div>
  );
}

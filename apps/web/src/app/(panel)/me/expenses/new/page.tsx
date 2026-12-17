'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { BackLink } from '@/components/registry/back-link';
import { ExpenseForm, ExpenseQueueBanner } from '@/components/staff/expense';
import { Card, PageHeader } from '@/components/ui/misc';

/** Harcama gir (telefon, tek ekran). */
export default function NewExpensePage() {
  const t = useTranslations('hr.expense');
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me/expenses">{t('mineTitle')}</BackLink>
      </div>
      <PageHeader icon={<ReceiptText />} title={t('newTitle')} description={t('newHint')} />
      <ExpenseQueueBanner />
      <Card className="p-4">
        <ExpenseForm
          onDone={(r) => {
            void qc.invalidateQueries({ queryKey: ['expenses'] });
            router.replace(r.expense ? `/expenses/${r.expense.id}` : '/me/expenses');
          }}
        />
      </Card>
    </div>
  );
}

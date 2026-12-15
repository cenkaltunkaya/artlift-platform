'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { CustomerForm, emptyCustomer } from '@/components/registry/customer-form';
import { Card, PageHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import type { Customer } from '@/lib/types';

export default function NewCustomerPage() {
  const t = useTranslations('customers');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div>
      <BackLink href="/customers">{t('title')}</BackLink>
      <PageHeader title={t('new')} />
      <Card className="p-5 sm:p-6">
        <CustomerForm
          isNew
          defaultValues={emptyCustomer}
          submitLabel={t('create')}
          onSubmit={async (v) => {
            const c = await post<Customer>('/customers', v);
            await qc.invalidateQueries({ queryKey: ['customers'] });
            toast.success(tc('saved'));
            router.replace(`/customers/${c.id}`);
          }}
        />
      </Card>
    </div>
  );
}

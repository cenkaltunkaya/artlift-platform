'use client';
import { AccordionGroup } from '@/components/ui/accordion';
import { Building } from 'lucide-react';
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
      <PageHeader icon={<Building />} title={t('new')} description={t('newDescription')} />
      {/* Telefonda bölümler kapalı akordeon: zorunlu alanlar ilk bölümde açık (Cenk 20.12 / 22.12). */}
      <AccordionGroup mobileOnly multiple defaultOpen="cu-identity">
        <Card>
          <CustomerForm
            isNew
            cancelHref="/customers"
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
      </AccordionGroup>
    </div>
  );
}

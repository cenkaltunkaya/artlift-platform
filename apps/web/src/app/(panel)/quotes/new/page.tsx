'use client';

import { FilePlus2 } from 'lucide-react';
import { QUOTE_TYPES, type QuoteType } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { QuoteEditor } from '@/components/quotes/quote-editor';
import { BackLink } from '@/components/registry/back-link';
import { PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { Customer } from '@/lib/types';

function NewQuote() {
  const t = useTranslations('quotes.editor');
  const params = useSearchParams();
  const customerId = params.get('customer');
  const type = (QUOTE_TYPES as readonly string[]).includes(params.get('type') ?? '')
    ? (params.get('type') as QuoteType)
    : undefined;
  const customer = useQuery({
    queryKey: ['customer', customerId],
    queryFn: () => api<Customer>(`/customers/${customerId}`),
    enabled: !!customerId,
  });
  return (
    <div>
      <BackLink href="/quotes">{t('back')}</BackLink>
      <PageHeader icon={<FilePlus2 />} title={t('newTitle')} description={t('newDescription')} />
      {customerId && customer.isLoading ? (
        <Skeleton className="h-64" />
      ) : (
        <QuoteEditor
          preset={{
            customer: customer.data
              ? {
                  id: customer.data.id,
                  name: customer.data.name,
                  status: customer.data.status,
                  addVat: customer.data.addVat,
                }
              : null,
            type,
            elevatorId: params.get('elevator') ?? undefined,
            buildingId: params.get('building') ?? undefined,
          }}
        />
      )}
    </div>
  );
}

export default function NewQuotePage() {
  return (
    <Suspense>
      <NewQuote />
    </Suspense>
  );
}

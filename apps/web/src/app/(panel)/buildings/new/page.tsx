'use client';
import { Building2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { CustomerPicker } from '@/components/quotes/customer-picker';
import { BackLink } from '@/components/registry/back-link';
import { BuildingForm, buildingDefaultsFromCustomer, emptyBuilding } from '@/components/registry/building-form';
import { FormSteps } from '@/components/ui/accordion';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import type { Building, Customer } from '@/lib/types';

// Carinin ili de boşsa eski varsayılan (Bursa) korunur.
const withCityFallback = <T extends { city?: string | null }>(v: T): T => ({ ...v, city: v.city || 'Bursa' });

function NewBuilding() {
  const t = useTranslations('buildings');
  const tc = useTranslations('common');
  const tcu = useTranslations('customers');
  const router = useRouter();
  const qc = useQueryClient();
  const customerId = useSearchParams().get('customer') ?? '';
  const customer = useQuery({ queryKey: ['customer', customerId], queryFn: () => api<Customer>(`/customers/${customerId}`), enabled: !!customerId });

  // Adres doğrudan açılırsa (cari seçilmeden) önce cari seçtirilir; seçilince normal form açılır.
  if (!customerId)
    return (
      <div>
        <BackLink href="/customers">{tcu('title')}</BackLink>
        <PageHeader icon={<Building2 />} title={t('new')} description={t('pickCustomer')} />
        <Card className="p-4 sm:p-5">
          <CustomerPicker value={null} onChange={(c) => c && router.replace(`/buildings/new?customer=${c.id}`)} />
        </Card>
      </div>
    );
  if (customer.isLoading) return <Skeleton className="h-64" />;
  if (!customer.data) return <EmptyState title={tcu('notFound')} />;

  return (
    <div>
      <BackLink href={`/customers/${customerId}`}>{customer.data.name}</BackLink>
      <PageHeader icon={<Building2 />} title={t('new')} description={customer.data.name} />
      <Card>
        <FormSteps>
          <BuildingForm
            isNew
            cancelHref={`/customers/${customerId}`}
            defaultValues={withCityFallback(buildingDefaultsFromCustomer(emptyBuilding(customerId, ''), customer.data))}
            submitLabel={t('create')}
            onSubmit={async (v) => {
              const b = await post<Building>('/buildings', v);
              await qc.invalidateQueries({ queryKey: ['buildings'] });
              await qc.invalidateQueries({ queryKey: ['customer', customerId] });
              toast.success(tc('saved'));
              router.replace(`/buildings/${b.id}`);
            }}
          />
        </FormSteps>
      </Card>
    </div>
  );
}

export default function NewBuildingPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <NewBuilding />
    </Suspense>
  );
}

'use client';
import { AccordionGroup } from '@/components/ui/accordion';
import { Building2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { BuildingForm, buildingDefaultsFromCustomer, emptyBuilding } from '@/components/registry/building-form';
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

  if (!customerId) return <EmptyState title={tcu('notFound')} />;
  if (customer.isLoading) return <Skeleton className="h-64" />;
  if (!customer.data) return <EmptyState title={tcu('notFound')} />;

  return (
    <div>
      <BackLink href={`/customers/${customerId}`}>{customer.data.name}</BackLink>
      <PageHeader icon={<Building2 />} title={t('new')} description={customer.data.name} />
      {/* Telefonda bölümler kapalı akordeon: zorunlu alanlar ilk bölümde açık (Cenk 20.12 / 22.12). */}
      <AccordionGroup mobileOnly multiple defaultOpen="bu-identity">
        <Card>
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
        </Card>
      </AccordionGroup>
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

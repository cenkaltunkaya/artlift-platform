'use client';
import { AccordionGroup } from '@/components/ui/accordion';
import { ArrowUpDown } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { ElevatorForm, emptyElevator } from '@/components/registry/elevator-form';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import type { Building, Elevator } from '@/lib/types';

function NewElevator() {
  const t = useTranslations('elevators');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  const buildingId = useSearchParams().get('building') ?? '';
  const building = useQuery({ queryKey: ['building', buildingId], queryFn: () => api<Building>(`/buildings/${buildingId}`), enabled: !!buildingId });
  if (buildingId && building.isLoading) return <Skeleton className="h-64" />;

  return (
    <div>
      {building.data ? <BackLink href={`/buildings/${buildingId}`}>{building.data.name}</BackLink> : <BackLink href="/elevators">{t('title')}</BackLink>}
      <PageHeader icon={<ArrowUpDown />} title={t('new')} description={building.data ? `${building.data.name} · ${building.data.customer.name}` : undefined} />
      {/* Telefonda bölümler kapalı akordeon: zorunlu alanlar ilk bölümde açık (Cenk 20.12 / 22.12). */}
      <AccordionGroup mobileOnly multiple defaultOpen="el-identity">
        <Card>
          <ElevatorForm
            isNew
            cancelHref={building.data ? `/buildings/${buildingId}` : '/elevators'}
            pickBuilding={!building.data}
            defaultValues={emptyElevator(building.data?.id ?? '')}
            submitLabel={t('create')}
            onSubmit={async (v) => {
              const e = await post<Elevator>('/elevators', v);
              await qc.invalidateQueries({ queryKey: ['elevators'] });
              await qc.invalidateQueries({ queryKey: ['customer'] });
              toast.success(tc('saved'));
              router.replace(`/elevators/${e.id}`);
            }}
          />
        </Card>
      </AccordionGroup>
    </div>
  );
}

export default function NewElevatorPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <NewElevator />
    </Suspense>
  );
}

'use client';
import { ElevatorIcon } from '@/components/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { ElevatorForm, emptyElevator } from '@/components/registry/elevator-form';
import { FormSteps } from '@/components/ui/accordion';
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
  // 26.12.2026: bina adı cari adıyla aynıysa (tek apartman) bina katmanı gösterilmez; geri cariye gider, ad bir kez yazılır.
  const b = building.data;
  const hidden = !!b && b.name === b.customer.name;
  const backHref = b ? (hidden ? `/customers/${b.customer.id}` : `/buildings/${buildingId}`) : '/elevators';

  return (
    <div>
      <BackLink href={backHref}>{b ? b.name : t('title')}</BackLink>
      <PageHeader icon={<ElevatorIcon />} title={t('new')} description={b ? (hidden ? b.name : `${b.name} · ${b.customer.name}`) : undefined} />
      <Card>
        <FormSteps>
          <ElevatorForm
            isNew
            cancelHref={backHref}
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
        </FormSteps>
      </Card>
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

'use client';
import { Building } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { CountStepper } from '@/components/registry/count-stepper';
import { CustomerForm, emptyCustomer, type CustomerKind } from '@/components/registry/customer-form';
import { FormSteps } from '@/components/ui/accordion';
import { Field } from '@/components/ui/field';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useCan } from '@/lib/session';
import type { Customer } from '@/lib/types';

function NewCustomer() {
  const t = useTranslations('customers');
  const tc = useTranslations('common');
  const te = useTranslations('elevators');
  const router = useRouter();
  const qc = useQueryClient();
  const can = useCan();
  // Yönetim şirketinin sayfasından "Bina ekle": yeni cari o şirkete bağlı açılır (26.12.2026, ADR-0013).
  const parentId = useSearchParams().get('parent') ?? '';
  const parent = useQuery({ queryKey: ['customer', parentId], queryFn: () => api<Customer>(`/customers/${parentId}`), enabled: !!parentId });
  const lockedParent = parent.data?.isManagementCompany ? { id: parent.data.id, name: parent.data.name } : null;
  // 26.12.2026 (Cenk): apartman carisinde bina ayrıca açtırılmaz; asansör adedi burada sorulur, kayıtla birlikte açılır.
  const [kind, setKind] = useState<CustomerKind>('BUILDING');
  const [elevators, setElevators] = useState(1);
  const askElevators = can('elevator.create') && can('building.create') && kind !== 'MANAGEMENT';
  if (parentId && parent.isLoading) return <Skeleton className="h-64" />;
  const backHref = lockedParent ? `/customers/${lockedParent.id}` : '/customers';

  return (
    <div>
      <BackLink href={backHref}>{lockedParent ? lockedParent.name : t('title')}</BackLink>
      <PageHeader icon={<Building />} title={lockedParent ? t('managed.newTitle') : t('new')} description={lockedParent ? t('managed.newDescription') : t('newDescription')} />
      <Card>
        <FormSteps>
          <CustomerForm
            isNew
            kind={kind}
            onKindChange={(k) => {
              setKind(k);
              // Apartmanda çoğunlukla bir asansör vardır; şirket/şahısta (parça satışı) çoğunlukla yoktur.
              setElevators(k === 'BUILDING' ? 1 : 0);
            }}
            lockedParent={lockedParent}
            identityExtra={
              askElevators && (
                <Field label={t('elevatorCount.label')} hint={t('elevatorCount.hint')}>
                  {(id, d) => <CountStepper id={id} describedBy={d} value={elevators} onChange={setElevators} decreaseLabel={t('elevatorCount.decrease')} increaseLabel={t('elevatorCount.increase')} />}
                </Field>
              )
            }
            cancelHref={backHref}
            defaultValues={{ ...emptyCustomer, parentCustomerId: lockedParent?.id ?? null }}
            submitLabel={t('create')}
            onSubmit={async (v) => {
              const c = await post<Customer>('/customers', v);
              let failed = false;
              if (askElevators && elevators > 0) {
                // Cari kaydedildi; asansörler eklenemezse kayıt geri alınmaz, cari sayfasından eklenir.
                await post(`/customers/${c.id}/elevators`, { count: elevators, baseName: te('defaultName') }).catch(() => (failed = true));
              }
              await qc.invalidateQueries({ queryKey: ['customers'] });
              await qc.invalidateQueries({ queryKey: ['customer'] });
              await qc.invalidateQueries({ queryKey: ['elevators'] });
              if (failed) toast.warning(t('elevatorCount.failed'));
              else toast.success(tc('saved'));
              router.replace(`/customers/${c.id}`);
            }}
          />
        </FormSteps>
      </Card>
    </div>
  );
}

export default function NewCustomerPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <NewCustomer />
    </Suspense>
  );
}

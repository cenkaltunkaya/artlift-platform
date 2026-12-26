'use client';
import { Building } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { CountStepper } from '@/components/registry/count-stepper';
import { Field } from '@/components/ui/field';
import { useCan } from '@/lib/session';
import { CustomerForm, emptyCustomer } from '@/components/registry/customer-form';
import { FormSteps } from '@/components/ui/accordion';
import { Card, PageHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import type { Customer } from '@/lib/types';

export default function NewCustomerPage() {
  const t = useTranslations('customers');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  const te = useTranslations('elevators');
  const can = useCan();
  // 26.12.2026 (Cenk): apartman carisinde bina ayrıca açtırılmaz; asansör adedi burada sorulur, kayıtla birlikte açılır.
  const [elevators, setElevators] = useState(1);
  const askElevators = can('elevator.create') && can('building.create');
  return (
    <div>
      <BackLink href="/customers">{t('title')}</BackLink>
      <PageHeader icon={<Building />} title={t('new')} description={t('newDescription')} />
      <Card>
        <FormSteps>
          <CustomerForm
            isNew
            identityExtra={
              askElevators && (
                <Field label={t('elevatorCount.label')} hint={t('elevatorCount.hint')}>
                  {(id, d) => <CountStepper id={id} describedBy={d} value={elevators} onChange={setElevators} decreaseLabel={t('elevatorCount.decrease')} increaseLabel={t('elevatorCount.increase')} />}
                </Field>
              )
            }
            cancelHref="/customers"
            defaultValues={emptyCustomer}
            submitLabel={t('create')}
            onSubmit={async (v) => {
              const c = await post<Customer>('/customers', v);
              let failed = false;
              if (askElevators && elevators > 0) {
                // Cari kaydedildi; asansörler eklenemezse kayıt geri alınmaz, cari sayfasından eklenir.
                await post(`/customers/${c.id}/elevators`, { count: elevators, baseName: te('defaultName') }).catch(() => (failed = true));
              }
              await qc.invalidateQueries({ queryKey: ['customers'] });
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

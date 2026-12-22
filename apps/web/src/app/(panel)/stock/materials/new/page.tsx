'use client';
import { Package } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { emptyMaterial, MaterialForm } from '@/components/stock/material-form';
import { FormSteps } from '@/components/ui/accordion';
import { Card, PageHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import type { Material } from '@/lib/stock';

export default function NewMaterialPage() {
  const t = useTranslations('stock.materials');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div>
      <BackLink href="/stock/materials">{t('title')}</BackLink>
      <PageHeader icon={<Package />} title={t('new')} />
      <Card>
        <FormSteps>
        <MaterialForm
          isNew
          defaultValues={emptyMaterial}
          submitLabel={t('create')}
          onSaveAndNew={async (v) => {
            const m = await post<Material>('/materials', v);
            void qc.invalidateQueries({ queryKey: ['materials'] });
            void qc.invalidateQueries({ queryKey: ['material-categories'] });
            toast.success(t('createdNext', { code: m.code, name: m.name }));
          }}
          onSubmit={async (v) => {
            const m = await post<Material>('/materials', v);
            await qc.invalidateQueries({ queryKey: ['materials'] });
            void qc.invalidateQueries({ queryKey: ['material-categories'] });
            toast.success(t('created', { code: m.code }));
            router.replace(`/stock/materials/${m.id}`);
          }}
        />
        </FormSteps>
      </Card>
    </div>
  );
}

'use client';
import { guessOpeningMapping } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { MappingStep, OpeningSteps, PreviewStep, suggestKey } from '@/components/account/opening';
import { BackLink } from '@/components/registry/back-link';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import type { OpeningImport, OpeningMappingValue } from '@/lib/account';
import { api } from '@/lib/api';

/** Açılış Fişi sihirbazı: sütun eşleme → açılış tarihi → önizleme (elle eşleştir / atla) → onay. */
export default function OpeningWizardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('account.opening');
  const qc = useQueryClient();
  const key = ['account', 'opening-import', id];
  const q = useQuery({ queryKey: key, queryFn: () => api<OpeningImport>(`/account/opening-imports/${id}`) });
  const [remap, setRemap] = useState(false);
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/account/opening" className="text-brand hover:underline">{t('title')}</Link>} />;
  const imp = q.data;
  const update = (v: OpeningImport) => {
    qc.setQueryData(key, v);
    void qc.invalidateQueries({ queryKey: ['account', 'opening-imports'] });
  };
  const mapping = (): OpeningMappingValue => {
    if (imp.mapping) return imp.mapping;
    try {
      const s = sessionStorage.getItem(suggestKey(id));
      if (s) return JSON.parse(s) as OpeningMappingValue;
    } catch {
      // yok sayılır
    }
    return guessOpeningMapping(imp.headers);
  };
  const mappingStep = imp.status === 'DRAFT' || remap;
  const step = mappingStep ? 1 : imp.status === 'COMMITTED' ? 3 : 2;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/account/opening">{t('title')}</BackLink>
        <PageHeader icon={<ScrollText />} title={`${t('title')} · ${imp.number}`} description={t('fileLine', { file: imp.fileName, rows: imp.rowCount })} />
      </div>
      <OpeningSteps current={step} />
      {mappingStep ? (
        <MappingStep
          imp={imp}
          initial={mapping()}
          onCancel={remap ? () => setRemap(false) : undefined}
          onDone={(v) => {
            update(v);
            setRemap(false);
          }}
        />
      ) : (
        <PreviewStep imp={imp} onChange={update} onRemap={() => setRemap(true)} />
      )}
    </div>
  );
}

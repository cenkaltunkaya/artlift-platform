'use client';
import { LABEL_STATUSES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { OverviewPage } from '@/lib/inspections';

const tone = { VALID: 'text-success', DUE_SOON: 'text-warning', EXPIRED: 'text-danger', NO_DATE: 'text-warning', NONE: 'text-muted' } as const;

/** Ana sayfada etiket özeti: durumlara göre asansör sayısı; her sayı listeyi o durumla açar. */
export function LabelSummaryTile({ href }: { href: string }) {
  const t = useTranslations('inspections');
  const q = useQuery({ queryKey: ['inspections', 'overview', 'summary'], queryFn: () => api<OverviewPage>('/inspections/overview?limit=1'), staleTime: 60_000 });
  return (
    <Card className="mb-8 p-4">
      <div className="mb-3 flex items-center gap-2">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
          <BadgeCheck className="size-4" />
        </span>
        <h2 className="text-base font-semibold">{t('dashboard.title')}</h2>
        <Link href={href} className="ms-auto text-sm text-brand hover:underline">
          {t('dashboard.open')}
        </Link>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {LABEL_STATUSES.map((s) => (
          <li key={s}>
            <Link href={href === '/inspections' ? `/inspections?labelStatus=${s}` : href} className="flex min-h-14 flex-col justify-center rounded-lg border border-line px-3 py-2 hover:border-brand/40">
              <span className={cn('text-xl font-semibold tabular-nums', q.data?.counts[s] ? tone[s] : '')}>{q.data ? q.data.counts[s] : '…'}</span>
              <span className="text-[0.8125rem] text-muted">{t(`labelStatus.${s}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

'use client';
import type { ContractStatus, QuoteStatus } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { CONTRACT_STATUS_TONE, QUOTE_STATUS_TONE, type CustomerStatus } from '@/lib/quotes';

export function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  const t = useTranslations('quotes.status');
  return <Badge tone={QUOTE_STATUS_TONE[status]}>{t(status)}</Badge>;
}

export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  const t = useTranslations('contracts.status');
  return <Badge tone={CONTRACT_STATUS_TONE[status]}>{t(status)}</Badge>;
}

/** Aday cari işareti (müşteri ise hiçbir şey gösterilmez). */
export function ProspectBadge({ status, className }: { status: CustomerStatus | undefined; className?: string }) {
  const t = useTranslations('customers.status');
  if (status !== 'PROSPECT') return null;
  return (
    <Badge tone="warning" className={className}>
      {t('PROSPECT')}
    </Badge>
  );
}

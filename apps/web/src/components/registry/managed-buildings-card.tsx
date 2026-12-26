'use client';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronRight, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { BalanceText } from '@/components/account/parts';
import { ProspectBadge } from '@/components/quotes/badges';
import { LinkButton } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

type Managed = {
  items: { id: string; name: string; code: string | null; district: string | null; address: string | null; status: 'ACTIVE' | 'PROSPECT'; deactivatedAt: string | null; buildingCount: number; elevatorCount: number; balance?: string }[];
  /** Bağlı carilerin toplam bakiyesi; cari hesabı göremeyen rolde null. */
  total: string | null;
};

/**
 * Yönetim şirketinin sayfasında "Binalar/Asansörler" kartının yerine geçer (26.12.2026, ADR-0013): yönettiği binalar
 * listelenir. Her satır kendi hesabı olan ayrı bir caridir; toplam yalnız gösterim içindir.
 */
export function ManagedBuildingsCard({ customerId, archived }: { customerId: string; archived: boolean }) {
  const t = useTranslations('customers.managed');
  const tc = useTranslations('customers');
  const ta = useTranslations('account');
  const can = useCan();
  const list = useQuery({ queryKey: ['customer', customerId, 'managed'], queryFn: () => api<Managed>(`/customers/${customerId}/managed`) });
  const rows = list.data?.items ?? [];
  return (
    <Card data-testid="managed-buildings">
      <CardHeader
        icon={<Building2 />}
        title={t('title')}
        summary={list.data ? t('summary', { count: rows.length }) : undefined}
        actions={
          can('customer.create') &&
          !archived && (
            <LinkButton href={`/customers/new?parent=${customerId}`} size="sm" variant="secondary">
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </LinkButton>
          )
        }
      />
      {list.isLoading ? (
        <Skeleton className="m-4 h-16" />
      ) : rows.length ? (
        <>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/customers/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                  <Building2 className="size-5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {r.name}
                      <ProspectBadge status={r.status} />
                      {r.deactivatedAt && <Badge tone="warning">{ta('inactive')}</Badge>}
                    </span>
                    <span className="block truncate text-sm text-muted">{[tc('counts', { buildings: r.buildingCount, elevators: r.elevatorCount }), r.district].filter(Boolean).join(' · ')}</span>
                  </span>
                  {r.balance !== undefined && (
                    <span className="shrink-0 text-end text-sm whitespace-nowrap">
                      <BalanceText value={r.balance} />
                    </span>
                  )}
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {list.data?.total != null && (
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm sm:px-5" data-testid="managed-total">
              <span className="text-muted">{t('total')}</span>
              <span className="font-semibold">
                <BalanceText value={list.data.total} />
              </span>
            </div>
          )}
        </>
      ) : (
        <EmptyState title={t('empty')} description={t('emptyHint')} />
      )}
    </Card>
  );
}

'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, PackageSearch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { Elevator, Page } from '@/lib/types';

/**
 * 18.12.2026 (Cenk): ana sayfada "Parça bekleyen asansörler". Arıza "Yedek parça bekleniyor" ile giderilince asansör
 * burada görünür; asansör yeniden çalışır duruma gelince düşer. Liste boşsa kart hiç görünmez (kalabalık yapmasın).
 */
export function WaitingPartsCard() {
  const t = useTranslations('dashboard.waitingParts');
  const q = useQuery({
    queryKey: ['elevators', 'waiting-parts'],
    queryFn: () => api<Page<Elevator>>('/elevators?runState=WAITING_PARTS&limit=50'),
    staleTime: 60_000,
  });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <Card className="min-w-0" data-testid="waiting-parts">
      <CardHeader
        icon={<PackageSearch />}
        title={t('title')}
        actions={
          <Link href="/elevators?runState=WAITING_PARTS" className="tap-44 text-sm font-medium text-brand hover:underline">
            {t('seeAll', { count: items.length })}
          </Link>
        }
      />
      <ul className="divide-y divide-line">
        {items.slice(0, 5).map((e) => (
          <li key={e.id}>
            <Link href={`/elevators/${e.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning [&>svg]:size-[18px]">
                <PackageSearch />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {e.building.name} – {e.name}
                </span>
                <span className="block truncate text-xs text-muted">
                  <span className="text-warning">{t('badge')}</span> · <span className="font-mono">{e.code}</span>
                  {e.building.customer.name !== e.building.name && ` · ${e.building.customer.name}`}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

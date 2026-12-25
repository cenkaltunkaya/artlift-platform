'use client';
import { useQuery } from '@tanstack/react-query';
import type { FaultStatus, LabelStatus } from '@artlift/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

type EndingRow = { id: string; number: string; customer: string; days: number; date: string | null };
type Capped = { count: number; /** Sayı sınırına ulaşıldı: "50+" gösterilir. */ more: boolean };

/** `GET /home-summary`: izni olmayan kutu null; alınamayan kutunun adı `failed` içinde. */
type HomeSummary = {
  faults: {
    counts: { OPEN: number; ASSIGNED: number; IN_PROGRESS: number; TRAPPED: number };
    items: { id: string; number: string; status: FaultStatus; trapped: boolean; createdAt: string; elevator: { name: string; building: { name: string } } }[];
  } | null;
  maintenance: { counts: { PLANNED: number; IN_PROGRESS: number; COMPLETED: number }; overdue: number } | null;
  quoteStats: { awaiting: number } | null;
  quotesNotStarted: { count: number } | null;
  quotesExpiring: (Capped & { items: EndingRow[] }) | null;
  contracts: (Capped & { items: EndingRow[] }) | null;
  labels: { counts: Record<LabelStatus, number> } | null;
  stockCritical: Capped | null;
  workOrdersOverdue: Capped | null;
  failed: string[];
};
type BoxKey = Exclude<keyof HomeSummary, 'failed'>;

const STALE = 60_000;
const PERMS = ['fault.read', 'maintenance.read', 'quote.read', 'contract.read', 'inspection.read', 'inspection.manage', 'stock.read', 'workorder.read'] as const;

export const countText = (c: Capped) => (c.more ? `${c.count}+` : c.count);

/**
 * Ana sayfa kutularının tek isteği (mimari-10; önce 9 ayrı liste). Kişinin her başarılı yazmasından sonra tazelenir
 * (`['dashboard']`, providers.tsx). `box(ad)`, kutuyu ayrı bir sorgu gibi verir: yalnız o kutu alınamadıysa hata odur,
 * diğerleri gösterilir; "Tekrar dene" isteği yeniler.
 */
export function useHomeSummary() {
  const can = useCan();
  const q = useQuery({
    queryKey: ['dashboard', 'home-summary'],
    queryFn: () => api<HomeSummary>('/home-summary'),
    enabled: PERMS.some((p) => can(p)),
    // Eksik kutuyla gelen yanıt taze sayılmaz: sayfaya dönünce yeniden denenir.
    staleTime: (query) => (query.state.data?.failed.length ? 0 : STALE),
  });
  const box = <K extends BoxKey>(key: K) => {
    const failed = q.data?.failed.includes(key) ?? false;
    return {
      data: (q.data?.[key] ?? undefined) as NonNullable<HomeSummary[K]> | undefined,
      isError: q.isError || failed,
      isLoading: q.isLoading,
      isFetching: q.isFetching,
      error: q.error,
      fetchStatus: q.fetchStatus,
      refetch: q.refetch,
    };
  };
  return { box };
}

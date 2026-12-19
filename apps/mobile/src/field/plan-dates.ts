import { useQuery } from '@tanstack/react-query';
import { useApp } from '../app-state';

const CACHE = 'field.maintenance.planDates';
type MineResponse = { items: { id: string; plannedDate: string | null }[] };

/**
 * Bakımların planlanan günü (Bugün kartındaki "Gecikti · 8 Ara"). Saha paketinde gün alanı yok; web'in kullandığı
 * `/maintenance/mine` ucundan alınır ve telefonda saklanır, çekimsiz açılışta son bilinen günler gösterilir.
 */
export function usePlanDates(enabled: boolean) {
  const { services, online, packageTick } = useApp();
  return useQuery({
    queryKey: ['plan-dates', packageTick],
    enabled,
    networkMode: 'always',
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Record<string, string | null>> => {
      if (online) {
        try {
          const r = await services.api.get<MineResponse>('/maintenance/mine');
          const map = Object.fromEntries(r.items.map((m) => [m.id, m.plannedDate]));
          await services.db.setMeta(CACHE, JSON.stringify(map));
          return map;
        } catch {
          /* çekim zayıf: son bilinen günler */
        }
      }
      try {
        return JSON.parse((await services.db.getMeta(CACHE)) ?? '{}') as Record<string, string | null>;
      } catch {
        return {};
      }
    },
  });
}

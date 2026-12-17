import { useQuery } from '@tanstack/react-query';
import { useApp } from '../app-state';
import type { OutboxItem } from '../offline/types';
import type { Catalog, FieldPackage, SyncBuilding, SyncElevator } from './types';

export type PackageView = {
  pkg: FieldPackage | null;
  catalog: Catalog | null;
  lastSync: string | null;
  elevator: (id: string) => SyncElevator | undefined;
  building: (id: string) => SyncBuilding | undefined;
  elevatorByCode: (code: string) => SyncElevator | undefined;
};

/** Telefondaki saha paketi (çekim gerekmez). */
export function usePackage() {
  const { services, packageTick } = useApp();
  return useQuery({
    queryKey: ['field-package', packageTick],
    networkMode: 'always',
    queryFn: async (): Promise<PackageView> => {
      const [pkg, catalog, lastSync] = await Promise.all([services.sync.getPackage(), services.sync.getCatalog(), services.sync.lastSyncedAt()]);
      const el = new Map((pkg?.elevators ?? []).map((e) => [e.id, e]));
      const bl = new Map((pkg?.buildings ?? []).map((b) => [b.id, b]));
      const codes = new Map((pkg?.elevators ?? []).map((e) => [e.code.toUpperCase(), e]));
      return {
        pkg,
        catalog,
        lastSync,
        elevator: (id) => el.get(id),
        building: (id) => bl.get(id),
        elevatorByCode: (code) => codes.get(code.trim().toUpperCase()),
      };
    },
  });
}

/** Kuyruktaki kayıtlar (ekranlar "gönderilmeyi bekliyor" rozetini buradan gösterir). */
export function useOutbox() {
  const { services, outboxTick } = useApp();
  return useQuery({
    queryKey: ['outbox', outboxTick],
    networkMode: 'always',
    queryFn: () => services.outbox.list(),
  });
}

export const pendingFor = (items: OutboxItem[] | undefined, refId: string) =>
  (items ?? []).filter((o) => o.refId === refId && (o.status === 'PENDING' || o.status === 'SENDING'));

export function elevatorTitle(e: { code: string; name: string } | undefined, b?: { name: string }) {
  if (!e) return '';
  const name = b && e.name !== b.name && !e.name.startsWith(`${b.name} `) ? `${b.name} – ${e.name}` : e.name;
  return `${e.code} · ${name}`;
}

export function addressOf(b: SyncBuilding | undefined) {
  if (!b) return '';
  return [b.address, b.district, b.city].filter(Boolean).join(', ');
}

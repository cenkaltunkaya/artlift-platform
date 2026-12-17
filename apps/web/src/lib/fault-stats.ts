'use client';
import type { FaultStatsPeriod, RunState } from '@artlift/shared';

/** Ek istekler 1 — B.2 "En çok arıza yapan asansörler" yanıt tipleri. */
export type StatsPeriod = { key: FaultStatsPeriod; from: string; to: string };

export type FaultTop = {
  period: StatsPeriod;
  elevatorCount: number;
  items: {
    rank: number;
    elevator: { id: string; code: string; name: string };
    building: { id: string; name: string };
    total: number;
    trapped: number;
    open: number;
  }[];
};

type Counts = {
  total: number;
  trapped: number;
  ordinary: number;
  extraordinary: number;
  userError: number;
  open: number;
  lastFaultAt: string | null;
};

export type ElevatorStatsRow = Counts & {
  rank: number;
  elevator: { id: string; code: string; name: string; archived: boolean };
  building: { id: string; name: string };
  customer: { id: string; name: string };
  region: string | null;
  maintenanceTechnician: { id: string; firstName: string; lastName: string } | null;
  runState: RunState;
};

export type BuildingStatsRow = Counts & {
  rank: number;
  building: { id: string; name: string };
  customer: { id: string; name: string };
  region: string | null;
  elevatorCount: number;
};

type Base = {
  period: StatsPeriod;
  totals: Omit<Counts, 'lastFaultAt'>;
  count: number;
  offset: number;
  limit: number;
};
export type FaultStatsPage =
  | (Base & { groupBy: 'elevator'; items: ElevatorStatsRow[] })
  | (Base & { groupBy: 'building'; items: BuildingStatsRow[] });

/** Asansörün o dönemdeki (sayıma giren) arıza listesi: sayı satırdaki toplamla aynıdır. */
export const faultListHref = (elevatorId: string, p: { from: string; to: string }) =>
  `/faults?${new URLSearchParams({ tab: 'all', elevatorId, from: p.from, to: p.to, counted: 'true' })}`;

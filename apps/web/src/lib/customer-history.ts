import type { FaultStatus, RunState, StockUnit, WorkOrderStatus, WorkOrderType } from '@artlift/shared';
import type { SiteRowItem } from '@/components/work-orders/site-cards';

/**
 * GET /customers/:id/history (24.12.2026, docs/01 "Cari kartı — İş geçmişi"). Her grup kendi okuma iznine bağlıdır;
 * izni olmayan grup yanıtta hiç yoktur. İç maliyet hiçbir grupta gelmez; tutar yalnız teklif gruplarındadır.
 */
type Group<T> = { total: number; items: T[] };
export type HistoryElevator = { id: string; code: string; name: string; building: string };
export type HistorySite = SiteRowItem & {
  type: WorkOrderType;
  status: WorkOrderStatus;
  elevators: HistoryElevator[];
  completedAt: string | null;
  deliveredAt: string | null;
  warrantyUntil: string | null;
};
export type HistoryPart = { name: string; quantity: number; unit?: StockUnit | string | null };
export type CustomerHistory = {
  active?: Group<HistorySite>;
  revisions?: Group<HistorySite>;
  installations?: Group<HistorySite>;
  /** Giderilmiş arızalar (fault.read; eski "Geçmiş arızalar" kartının yerine) */
  faults?: Group<{
    id: string;
    number: string;
    elevator: HistoryElevator | null;
    description: string;
    runState: RunState | null;
    createdAt: string;
    resolvedAt: string | null;
    resolvedBy: string | null;
  }>;
  parts?: Group<{
    source: 'FAULT' | 'MAINTENANCE';
    id: string;
    number: string | null;
    date: string | null;
    elevator: HistoryElevator | null;
    technician: string | null;
    parts: HistoryPart[];
  }>;
  repairs?: Group<{
    id: string;
    number: string;
    revision: number;
    title: string;
    done: boolean;
    approvedAt: string | null;
    workDoneAt: string | null;
    building: string | null;
    elevators: HistoryElevator[];
    grandTotal: string | null;
    currency: string;
    fault: { id: string; number: string; status: FaultStatus; resolvedAt: string | null } | null;
  }>;
  partSales?: Group<{
    id: string;
    number: string;
    revision: number;
    title: string;
    deliveredAt: string | null;
    building: string | null;
    elevators: HistoryElevator[];
    lines: HistoryPart[];
    grandTotal: string | null;
    currency: string;
  }>;
};

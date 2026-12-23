import type { FaultStatus, RunState } from '@artlift/shared';

/** Portal yanıtları (web `lib/portal.ts` ile aynı; müşteri DTO'su — fiyat/maliyet yok). */
export type PortalElevator = {
  id: string;
  code: string;
  name: string;
  type: string;
  runState: RunState;
  workStatus?: 'INSTALLING' | 'REVISION' | null;
  labelColor: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE';
  labelValidUntil: string | null;
  labelStatus?: 'VALID' | 'DUE_SOON' | 'EXPIRED' | 'NONE';
  lastMaintenanceAt: string | null;
  openFaults: { id: string; number: string; status: FaultStatus; trapped: boolean; createdAt: string; awaitingParts?: boolean }[];
};

export type PortalHome = {
  pendingApprovals: number;
  buildings: { id: string; name: string; address: string | null; district: string | null; city: string | null; customer: { name: string }; elevators: PortalElevator[] }[];
};

export type PortalElevatorDetail = Omit<PortalElevator, 'lastMaintenanceAt' | 'openFaults'> & {
  identityNo: string | null;
  building: { id: string; name: string; address: string | null; district: string | null; city: string | null; customer: { name: string } };
  inspectionAppointment?: { plannedOn: string; timeWindow: string } | null;
  maintenances: { id: string; number: string | null; period: string; completedAt: string; faultCount: number; signed: boolean }[];
  faults: { id: string; number: string; status: FaultStatus; trapped: boolean; description: string; createdAt: string; resolvedAt: string | null; runState: RunState | null }[];
};

/** Hesabım (portal cari ekranı; müşteri DTO'su). */
export type PortalAccountHome = {
  customers: { id: string; name: string; balance: string | null; payer: boolean; canPay: boolean }[];
  onlinePayment: boolean;
};
export type PortalStatement = {
  customer: { id: string; name: string };
  closingBalance: string;
  rows: { id: string; number: string | null; date: string; kind: string; description: string; debit: string | null; credit: string | null; balance: string | null; invoiceNo: string | null }[];
};

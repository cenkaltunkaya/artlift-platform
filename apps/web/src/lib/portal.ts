'use client';
import type { FaultStatus, RunState } from '@artlift/shared';

export type PortalElevator = {
  id: string;
  code: string;
  name: string;
  type: string;
  runState: RunState;
  /** Aşama 8: montajda / revizyonda (tüm portal rolleri görür) */
  workStatus?: 'INSTALLING' | 'REVISION' | null;
  labelColor: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE';
  labelValidUntil: string | null;
  /** Aşama 9: Geçerli / Yaklaşıyor / Süresi geçti / Etiket yok (tüm müşteri rolleri) */
  labelStatus?: 'VALID' | 'DUE_SOON' | 'EXPIRED' | 'NONE';
  lastMaintenanceAt: string | null;
  openFaults: { id: string; number: string; status: FaultStatus; trapped: boolean; description: string | null; createdAt: string; departedAt: string | null; arrivedAt: string | null; awaitingParts?: boolean; mine?: boolean }[];
  /** Ek istekler 1: yalnız bina yöneticisi ve görevliye gelir (sakinde alan yoktur) */
  awaitingParts?: boolean;
};

export type PortalHome = {
  pendingApprovals: number;
  buildings: { id: string; name: string; address: string | null; district: string | null; city: string | null; customer: { name: string }; elevators: PortalElevator[] }[];
};

export type PortalElevatorDetail = Omit<PortalElevator, 'lastMaintenanceAt' | 'openFaults'> & {
  identityNo: string | null;
  building: { id: string; name: string; address: string | null; district: string | null; city: string | null; customer: { name: string } };
  /** Yalnızca bina yöneticisine gelir (alan yoksa görevli/sakin). */
  inspectionAppointment?: { plannedOn: string; timeWindow: string } | null;
  /** `technician`: bakımı yapan ("Emre K."); `technicianPhotoUrl`: yalnız bu kişi için imzalı fotoğraf adresi (23.12.2026). */
  maintenances: { id: string; number: string | null; period: string; completedAt: string; faultCount: number; signed: boolean; technician?: string | null; technicianPhotoUrl?: string | null }[];
  /** Sakin, başkasının bildirdiği arızada açıklamayı görmez (null); `mine` kendi bildirdiği arıza. */
  faults: {
    id: string;
    number: string;
    status: FaultStatus;
    trapped: boolean;
    description: string | null;
    createdAt: string;
    assignedAt: string | null;
    departedAt: string | null;
    arrivedAt: string | null;
    resolvedAt: string | null;
    /** Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı" anı */
    rescuedAt?: string | null;
    runState: RunState | null;
    /** "Hakan D." (yalnız ad ve soyadın baş harfi); atanmadıysa null. */
    technician: string | null;
    /** Teknisyenin fotoğrafı (varsa): yalnız bu kişi için imzalı, 1–2 gün geçerli adres (23.12.2026). */
    technicianPhotoUrl?: string | null;
    awaitingParts?: boolean;
    mine?: boolean;
  }[];
};

export type CustomerUser = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  status: 'PENDING' | 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  archivedAt: string | null;
  roleAssignments: { scopeType: 'BUILDING' | 'CUSTOMER'; scopeId: string; place: string; customerName: string; role: { id: string; name: string; systemKey: string | null } }[];
};

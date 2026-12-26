import type {
  Checklist,
  DriveType,
  FaultStatus,
  InspectionResult,
  MaintenanceStatus,
  PartRequestStatus,
  RunState,
  StockUnit,
} from '@artlift/shared';

/**
 * `GET /field/sync` yanıtı (apps/api/src/field/sync.views.ts ile birebir). Fiyat, maliyet ve iç not YOKTUR.
 * Paket bütün olarak değiştirilir (fark eşitlemesi yok; ADR-0006).
 */
export type SyncMaintenance = {
  id: string;
  elevatorId: string;
  period: string;
  status: MaintenanceStatus;
  startedAt: string | null;
  completedAt: string | null;
  performedByMe: boolean;
};
export type SyncFault = {
  id: string;
  number: string;
  elevatorId: string;
  status: FaultStatus;
  trapped: boolean;
  description: string;
  source: string;
  outOfHours: boolean;
  createdAt: string;
  assignedAt: string | null;
  departedAt: string | null;
  /** 19.12.2026: "Gördüm" anı (eski sunucu göndermezse yok) */
  seenAt?: string | null;
  arrivedAt: string | null;
  leftSiteAt: string | null;
  awaitingParts: boolean;
  /** Tur 6: arızayı bildiren (eski sunucu göndermezse yok) */
  reporterName?: string;
  reporterPhone?: string | null;
  /** Tur 6: sunucudaki parça talepleri (fiyatsız, notsuz; eski sunucu göndermezse yok) */
  partRequests?: SyncPartRequest[];
  /** Ar-Ge tur 8: "Acil" öncelik ve sahaya varış hedefi (dk; eski sunucu göndermezse yok) */
  urgent?: boolean;
  targetMinutes?: number;
  /** Ar-Ge tur 6 kalanları: "Yolcular kurtarıldı" anı ve kapanış formuna hazır gelecek onaylı parçalar (fiyatsız). */
  rescuedAt?: string | null;
  approvedParts?: SyncApprovedPart[];
};
export type SyncApprovedPart = { materialId: string | null; name: string; quantity: number; unit: StockUnit | null; partRequestId: string };
export type SyncPartRequest = {
  id: string;
  status: PartRequestStatus;
  requestedAt: string;
  requestedByMe: boolean;
  lines: { name: string; quantity: number; unit: StockUnit | null }[];
};
export type SyncWorkOrderStep = {
  id: string;
  position: number;
  title: string;
  required: boolean;
  status: 'TODO' | 'DONE' | 'NOT_NEEDED';
  elevatorId: string | null;
  doneAt: string | null;
};
export type SyncWorkOrder = {
  id: string;
  number: string;
  type: 'REVISION' | 'INSTALLATION';
  status: string;
  title: string;
  buildingId: string;
  elevatorIds: string[];
  createdElevatorId: string | null;
  responsibleIsMe: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  startedAt: string | null;
  steps: SyncWorkOrderStep[];
  /** mobil-06: müşteri işleri ve başlatılmış son muayene formu (eski sunucu göndermezse yok). */
  customerTasks?: SyncCustomerTask[];
  inspectionRequired?: boolean;
  inspection?: SyncInspection | null;
};
export type SyncCustomerTask = { id: string; title: string; status: 'PENDING' | 'DONE' };
export type SyncInspectionItem = { id: string; section: 'common' | DriveType; title: string; unit: string | null; result: InspectionResult | null; value: string };
export type SyncInspection = { elevatorId: string; driveType: DriveType; items: SyncInspectionItem[] };
export type SyncAppointment = {
  id: string;
  elevatorId: string;
  plannedOn: string | null;
  timeWindow: string;
  bodyName: string;
  status: string;
};
export type SyncElevator = {
  id: string;
  code: string;
  name: string;
  type: string;
  buildingId: string;
  driveType: DriveType | null;
  lifecycle: string;
  runState: RunState;
  labelColor: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE';
  labelValidUntil: string | null;
  maintenanceTechnicianIsMe: boolean;
  faultTechnicianIsMe: boolean;
  archived: boolean;
};
export type SyncBuilding = {
  id: string;
  name: string;
  customerId: string;
  region: string | null;
  city: string | null;
  district: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  managerName: string | null;
  managerPhone: string | null;
};
export type SyncStock = { materialId: string; code: string; name: string; unit: StockUnit; quantity: string };
export type FieldPackage = {
  userId: string;
  period: string;
  maintenances: SyncMaintenance[];
  faults: SyncFault[];
  workOrders: SyncWorkOrder[];
  inspectionAppointments: SyncAppointment[];
  elevators: SyncElevator[];
  buildings: SyncBuilding[];
  vehicleDepots: { id: string; name: string; plate: string | null }[];
  vehicleStock: SyncStock[];
  customers: { id: string; name: string; balance: string | null }[];
  templates: {
    maintenanceChecklist: Checklist;
    faultChecklist: Checklist;
    workOrderSteps: Record<string, unknown>;
    inspectionItems: Record<string, unknown>;
    inspectionBodies: string[];
    maintenanceRules: { locationRequired: boolean; qrRequired: boolean; radiusM: number; redLabelBlocked?: boolean };
  };
  generatedAt: string;
  balanceAsOf: string | null;
};
export type CatalogItem = {
  id: string;
  code: string;
  name: string;
  unit: StockUnit;
  category: string | null;
  brand: string | null;
  barcode: string | null;
  showInField: boolean;
};
export type Catalog = { items: CatalogItem[]; generatedAt: string };

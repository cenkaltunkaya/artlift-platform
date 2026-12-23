import type { FaultStatus, PartRequestStatus, RunState, StockUnit } from '@artlift/shared';

/** `photoFileId`: profil fotoğrafı (sunucu gönderirse; yoksa baş harfler). */
type UserRef = { id: string; firstName: string; lastName: string; phone?: string; photoFileId?: string | null };

/** `GET /faults` satırı (web `lib/faults.ts` FaultRow'un ofis ekranında kullanılan kısmı). */
export type OfficeFault = {
  id: string;
  number: string;
  status: FaultStatus;
  trapped: boolean;
  description: string;
  reporterName: string;
  reporterPhone: string | null;
  createdAt: string;
  awaitingParts?: boolean;
  /** Ar-Ge tur 8: hedef süre rozeti (eski sunucu göndermezse yok) */
  urgent?: boolean;
  arrivedAt?: string | null;
  targetMinutes?: number;
  assignee: UserRef | null;
  elevator: {
    id: string;
    code: string;
    name: string;
    runState: RunState;
    building: { id: string; name: string; address: string | null; district: string | null; city: string | null; latitude: number | null; longitude: number | null; managerName: string | null; managerPhone: string | null; customer: { id: string; name: string; phone: string | null } };
  };
};

export type PartRequestListItem = {
  id: string;
  status: PartRequestStatus;
  late: boolean;
  requestedAt: string;
  minutesWaiting: number;
  fault: { id: string; number: string; trapped: boolean; status: FaultStatus };
  elevator: { id: string; code: string; name: string };
  building: { id: string; name: string };
  customer: { id: string; name: string };
  requestedBy: UserRef;
  claimedBy: UserRef | null;
  lineCount: number;
  unregisteredCount: number;
  quote: { id: string; number: string; revision: number; status: string } | null;
};

/** Talep ayrıntısı: fiyat alanları ekranda GÖSTERİLMEZ (teklif toplamı web'de). */
export type PartRequestDetail = {
  id: string;
  status: PartRequestStatus;
  note: string;
  minutesWaiting: number;
  claimedBy: UserRef | null;
  requestedBy: UserRef;
  lines: { id: string; name: string; quantity: number; unit: StockUnit | null; unregistered: boolean; material: { code: string; name: string } | null }[];
  fault: { id: string; number: string; trapped: boolean; description: string };
  elevator: { id: string; code: string; name: string };
  building: { id: string; name: string; managerName: string | null };
  customer: { id: string; name: string };
  quote: { id: string; number: string; displayNumber?: string; status: string } | null;
  version: number;
};

export type StaffRef = { id: string; firstName: string; lastName: string; photoFileId?: string | null };

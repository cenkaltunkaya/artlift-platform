'use client';
import type { Checklist, FaultCause, FaultStatus, LocationStatus, QuoteStatus, QuoteType, RunState } from '@artlift/shared';
import type { FieldPartView } from './maintenance';
import type { ApprovedPart, FieldPartRequest } from './part-requests';

type UserRef = { id: string; firstName: string; lastName: string; phone: string };

export type FaultRow = {
  id: string;
  number: string;
  status: FaultStatus;
  trapped: boolean;
  /** 34. tur: "Acil" öncelik (mahsur değilse) */
  urgent?: boolean;
  description: string;
  reporterName: string;
  reporterPhone: string | null;
  source: 'OFFICE' | 'FIELD';
  outOfHours: boolean;
  assignMethod: 'CLAIM' | 'ASSIGN' | 'ON_CALL' | 'FIELD' | null;
  createdAt: string;
  assignedAt: string | null;
  arrivedAt: string | null;
  /** Aşama 12: nöbet çağrısında "Yola çıktım" anı */
  departedAt?: string | null;
  /** 19.12.2026: teknisyen "Gördüm" anı */
  seenAt?: string | null;
  resolvedAt: string | null;
  runState: RunState | null;
  cause: FaultCause | null;
  locationStatus: LocationStatus | null;
  startMethod: 'QR' | 'MANUAL' | null;
  signed: boolean;
  managerInformed: boolean;
  alertCount: number;
  /** Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı" anı */
  rescuedAt?: string | null;
  recentCount?: number;
  /** Ek istekler 1: "Parça onayı bekliyor" rozeti */
  awaitingParts?: boolean;
  /** Ar-Ge tur 8: sahaya varış hedefi (dk; eski sunucu göndermezse yok) */
  targetMinutes?: number;
  /** Ek istekler 1: "Sonra döneceğim" anı (varış bilgisi korunur) */
  leftSiteAt?: string | null;
  /** 23.12.2026: ertelenen gün ('YYYY-MM-DD'); hedef süre o günün 09:00'ından sayılır */
  postponedUntil?: string | null;
  postponeReason?: string;
  assignee: UserRef | null;
  openedBy: UserRef;
  elevator: {
    id: string;
    code: string;
    name: string;
    type: string;
    runState: RunState;
    /** 33. tur: atama önerisi için (arıza ayrıntısında gelir) */
    faultTechnicianId?: string | null;
    maintenanceTechnicianId?: string | null;
    building: {
      id: string;
      name: string;
      region: string | null;
      address: string | null;
      district: string | null;
      city: string | null;
      latitude: number | null;
      longitude: number | null;
      managerName: string | null;
      managerPhone: string | null;
      customer: { id: string; name: string; phone: string | null };
    };
  };
};

/** Ar-Ge tur 11: asansörün garanti durumu (sunucu hesaplar, bugün Türkiye günü). */
export type WarrantyView = { active: boolean; until: string | null; daysLeft: number | null };
/** Ar-Ge tur 11: memnuniyet anketi (yalnız arıza okuma izni olan ofise gelir). */
export type FaultSurveyView = { status: 'WAITING' | 'ANSWERED' | 'EXPIRED'; sentAt: string; answeredAt: string | null; rating: number | null; comment: string };

export type FaultDetail = FaultRow & {
  version: number;
  warranty?: WarrantyView;
  survey?: FaultSurveyView | null;
  /** Ofisin iç notu (müşteri tarafına hiç gitmez). */
  internalNote: string;
  /** 18.12: ofisten "Arızayı gider" ile kapatan */
  officeClosedBy?: { id: string; firstName: string; lastName: string } | null;
  checklist: Checklist | null;
  faultyItems: string[];
  parts: FieldPartView[];
  note: string;
  photoFileIds: string[];
  signatureFileId: string | null;
  signerName: string;
  managerSmsAt: string | null;
  cancelReason: string;
  cancelledAt: string | null;
  qrSkipReason: string;
  distanceM: number | null;
  latitude: number | null;
  longitude: number | null;
  receivedAt: string | null;
  /** Ek istekler 1: parça talepleri (fiyatsız) ve kapatma formuna hazır gelen onaylı parçalar */
  partRequests?: FieldPartRequest[];
  approvedParts?: ApprovedPart[];
  /** 19.12: ofisin arızadan doğrudan açtığı teklifler (fiyatsız) */
  faultQuotes?: FaultQuote[];
  /** Ar-Ge tur 6 kalanları: kurtarmayı işaretleyen ve QR'sız varışın ofis izni */
  rescuedBy?: { id: string; firstName: string; lastName: string } | null;
  qrPermission?: QrPermissionInfo | null;
};

/** QR'sız başlatmanın ofis izni (bakım ve arıza ayrıntısı). */
export type QrPermissionInfo = { id: string; reason: 'NO_LABEL' | 'DAMAGED' | 'CAMERA'; note: string; decidedAt: string | null; decidedBy: { id: string; firstName: string; lastName: string } | null };

export type FaultQuote = {
  id: string;
  number: string;
  type: QuoteType;
  status: QuoteStatus;
  createdAt: string;
  sentAt: string | null;
  decidedAt: string | null;
  cancelledAt: string | null;
  parts: { name: string; quantity: number; unit: string | null }[];
};

/** İki an arası süre: "1 sa 12 dk". */
export function durationText(from: string | null, to: string | null, t: (k: string, v: Record<string, number>) => string): string | null {
  if (!from || !to) return null;
  const min = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000));
  if (min < 60) return t('minutes', { m: min });
  const h = Math.floor(min / 60);
  if (h < 48) return t('hoursMinutes', { h, m: min % 60 });
  return t('days', { d: Math.floor(h / 24) });
}

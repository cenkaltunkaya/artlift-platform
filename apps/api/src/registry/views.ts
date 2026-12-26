import { searchKey } from '@artlift/shared';
import { elevatorWarranty } from './warranty.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Liste/ayrıntı cevaplarında dönen alanlar. `search`, `importRef` iç alanlardır, dönmez. */
export const customerSelect = {
  id: true,
  type: true,
  name: true,
  code: true,
  contactName: true,
  contactId: true,
  contactRole: true,
  contact: { select: { id: true, name: true, phone: true, email: true, archivedAt: true } },
  phone: true,
  email: true,
  city: true,
  district: true,
  address: true,
  taxNumber: true,
  taxOffice: true,
  smsEnabled: true,
  emailEnabled: true,
  eInvoice: true,
  addVat: true,
  defaultWithholdingTenths: true,
  paymentTermDays: true,
  openingDate: true,
  deactivatedAt: true,
  status: true,
  isManagementCompany: true,
  parentCustomerId: true,
  parent: { select: { id: true, name: true } },
  notes: true,
  archivedAt: true,
  version: true,
  createdAt: true,
} satisfies Prisma.CustomerSelect;

export const buildingSelect = {
  id: true,
  customerId: true,
  name: true,
  region: true,
  city: true,
  district: true,
  address: true,
  latitude: true,
  longitude: true,
  managerName: true,
  managerPhone: true,
  managerEmail: true,
  managerContactId: true,
  residentsSeeBalance: true,
  notes: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  customer: { select: { id: true, name: true, code: true, status: true, archivedAt: true } },
} satisfies Prisma.BuildingSelect;

const userRef = { select: { id: true, firstName: true, lastName: true } } as const;

export const elevatorSelect = {
  id: true,
  buildingId: true,
  code: true,
  name: true,
  type: true,
  identityNo: true,
  brand: true,
  installYear: true,
  capacityKg: true,
  stopCount: true,
  installerCompany: true,
  labelColor: true,
  labelDate: true,
  labelValidUntil: true,
  labelFixDeadline: true,
  detectionReportDone: true,
  warrantyStatus: true,
  warrantyUntil: true,
  handoverDate: true,
  maintenanceTechnicianId: true,
  maintenanceDay: true,
  runState: true,
  driveType: true,
  lifecycle: true,
  lastRevisionAt: true,
  lastRevisionWorkOrderId: true,
  faultTechnicianId: true,
  notes: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  maintenanceTechnician: userRef,
  faultTechnician: userRef,
  building: {
    select: {
      id: true,
      name: true,
      region: true,
      address: true,
      district: true,
      city: true,
      latitude: true,
      longitude: true,
      archivedAt: true,
      customer: { select: { id: true, name: true, code: true, status: true } },
    },
  },
} satisfies Prisma.ElevatorSelect;

type DecimalLike = { toNumber(): number } | null;
const num = (d: DecimalLike) => (d === null ? null : d.toNumber());
/** @db.Date alanları "2026-12-08" olarak döner (saat dilimi kayması olmasın). */
export const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
export const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(`${v}T00:00:00Z`) : null);

export function buildingView<T extends { latitude: DecimalLike; longitude: DecimalLike }>(b: T) {
  return { ...b, latitude: num(b.latitude), longitude: num(b.longitude) };
}

export function elevatorView(e: Prisma.ElevatorGetPayload<{ select: typeof elevatorSelect }>) {
  return {
    ...e,
    labelDate: day(e.labelDate),
    labelValidUntil: day(e.labelValidUntil),
    labelFixDeadline: day(e.labelFixDeadline),
    warrantyUntil: day(e.warrantyUntil),
    handoverDate: day(e.handoverDate),
    // Ar-Ge tur 11: garantide mi, kaç gün kaldı (bugün, Türkiye günü)
    warranty: elevatorWarranty(e),
    lastRevisionAt: day(e.lastRevisionAt),
    building: buildingView(e.building),
  };
}

export function customerSearch(c: { name: string; code?: string | null; contactName?: string | null; phone?: string | null; email?: string | null; taxNumber?: string | null }) {
  return searchKey(c.name, c.code, c.contactName, c.phone?.replace(/^\+90/, '0'), c.email, c.taxNumber);
}
export function buildingSearch(b: { name: string; region?: string | null; address?: string | null; district?: string | null; managerName?: string | null }) {
  return searchKey(b.name, b.region, b.address, b.district, b.managerName);
}
export function elevatorSearch(e: { name: string; code: string; identityNo?: string | null; brand?: string | null }) {
  return searchKey(e.name, e.code, e.identityNo, e.brand);
}

/** Arama terimini kelimelere bölüp her kelimenin geçmesini ister ("acar tekstil" → iki kelime de). */
export function searchWhere(q: string | undefined): { search: { contains: string } }[] {
  if (!q) return [];
  const digits = q.replace(/\D/g, '');
  // Telefon araması: "0532 740" → rakamlar birleşik aranır.
  const words = digits.length >= 4 && /^[\d\s()+-]+$/.test(q) ? [digits.replace(/^90/, '0')] : searchKey(q).split(' ');
  return words.filter(Boolean).map((w) => ({ search: { contains: w } }));
}

/** Cari durumu süzgeci: varsayılan yalnızca müşteriler; belirli bir cari/bina istendiyse süzülmez. */
export function customerStatusWhere(q: { customerStatus?: 'ACTIVE' | 'PROSPECT' | 'all'; customerId?: string; buildingId?: string }) {
  if (q.customerStatus === 'all') return {};
  if (q.customerStatus) return { status: q.customerStatus };
  if (q.customerId || q.buildingId) return {};
  return { status: 'ACTIVE' as const };
}

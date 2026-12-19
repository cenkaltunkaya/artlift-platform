import { fractionDigits, fx, fxText, MONEY_SCALE, normalizePhone, parseDecimalInput, searchKey, type DriveType, type ElevatorType, type LabelColor } from '@artlift/shared';
import type { Cell, Table } from './table.js';

/**
 * Liftdesk (veya aynı başlıkları kullanan Excel) dışa aktarımından Cari > Bina > Asansör planı çıkarır.
 * Saf fonksiyondur: veritabanına dokunmaz, önizleme ve kayıt aynı planı kullanır.
 *
 * Kurallar (proje sahibiyle kararlaştırıldı, 08.12.2026):
 * - Kayıtlar olduğu gibi aktarılır; "P" ile başlayan (pasif) kodlar dahil hiçbiri arşivlenmez.
 * - Aynı cari kodlu satırlar tek cari olur (ör. TOFAŞ 2192: Ölçüm Merkezi ve Pres Birimi aynı carinin binaları).
 * - Kodu yalnızca "P" olan ya da kodu boş satırlar birbirinden farklı firmalardır: ada göre ayrı cari olur, kod boş bırakılır.
 * - Bina: asansör listesindeki "Bina Adı" + adres. Adressiz satır, aynı adlı tek adresli binaya katılır.
 */

export type WarningCode =
  | 'MISSING_NAME'
  | 'INVALID_PHONE'
  | 'INVALID_EMAIL'
  | 'INVALID_DATE'
  | 'INVALID_NUMBER'
  | 'INVALID_PRICE'
  | 'AMBIGUOUS_PRICE'
  | 'PLACEHOLDER_CODE'
  | 'MERGED_SAME_CODE'
  | 'CUSTOMER_FROM_ELEVATOR'
  | 'DUPLICATE_IDENTITY_NO'
  | 'UNKNOWN_TYPE'
  | 'UNKNOWN_TECHNICIAN';

export interface ImportWarning {
  code: WarningCode;
  file: 'customers' | 'elevators';
  row: number;
  /** Ekranda gösterilecek değerler (ad, kod, hatalı değer). */
  params: Record<string, string>;
}

export interface PlannedElevator {
  ref: string;
  row: number;
  data: {
    name: string;
    type: ElevatorType;
    /** Aşama 8: tahrik sütunundan; yoksa tipten (hidrolik / makine dairesiz) */
    driveType: DriveType | null;
    identityNo: string | null;
    brand: string | null;
    installYear: number | null;
    capacityKg: number | null;
    stopCount: number | null;
    labelColor: LabelColor;
    labelDate: string | null;
    labelValidUntil: string | null;
    detectionReportDone: boolean;
  };
  maintenanceTechnicianName: string | null;
  faultTechnicianName: string | null;
  /** Modülü henüz olmayan bilgiler (sözleşme, bakım). Müşteriye gösterilmez. */
  importData: Record<string, string | number | null>;
}

export interface PlannedBuilding {
  ref: string;
  data: { name: string; region: string | null; city: string | null; address: string | null; managerName: string | null; managerPhone: string | null; notes: string | null };
  elevators: PlannedElevator[];
}

export interface PlannedCustomer {
  ref: string;
  rows: number[];
  data: {
    name: string;
    code: string | null;
    contactName: string | null;
    phone: string | null;
    email: string | null;
    city: string | null;
    smsEnabled: boolean;
    emailEnabled: boolean;
    addVat: boolean;
    eInvoice: boolean;
    notes: string | null;
  };
  buildings: PlannedBuilding[];
}

export interface ImportPlan {
  customers: PlannedCustomer[];
  warnings: ImportWarning[];
  counts: { customers: number; buildings: number; elevators: number; skippedRows: number };
}

/** Sütun başlığı eşanlamlıları (sadeleştirilmiş). İlk bulunan kullanılır. */
const CUSTOMER_COLS = {
  code: ['cari kod', 'cari kodu', 'musteri kodu'],
  name: ['firma adi', 'bina / sirket adi', 'cari adi', 'musteri adi', 'unvan', 'ad soyad / unvan'],
  contact: ['ilgili kisi', 'yetkili', 'yetkili / muhatap adi', 'yetkili kisi'],
  email: ['e-posta', 'eposta', 'email', 'e-mail'],
  phone: ['telefon', 'gsm', 'cep telefonu'],
  city: ['sehir', 'il'],
  sms: ['sms gonder'],
  sendEmail: ['e-posta gonder'],
  addVat: ['kdv ekle'],
  eInvoice: ['e-fatura', 'e fatura'],
} as const;

const ELEVATOR_COLS = {
  name: ['asansor adi'],
  type: ['asansor tipi', 'tip'],
  drive: ['tahrik', 'tahrik tipi', 'tahrik sistemi'],
  building: ['bina adi'],
  manager: ['yonetici adi'],
  code: ['cari kod', 'cari kodu'],
  managerPhone: ['yonetici telefon', 'yonetici telefonu'],
  nextMaintenance: ['bakim tarihi', 'sonraki bakim tarihi'],
  prevMaintenance: ['onceki bakim tarihi'],
  region: ['bolge'],
  label: ['etiket bilgisi', 'etiket'],
  labelDate: ['etiket tarihi'],
  labelValidUntil: ['sonraki etiket tarihi', 'etiket gecerlilik tarihi'],
  price: ['bakim fiyati', 'bakim ucreti'],
  address: ['adres'],
  fullAddress: ['acik adres'],
  identityNo: ['asansor kimlik no', 'kimlik no'],
  capacity: ['kapasite', 'kapasite (kg)'],
  stops: ['durak sayisi'],
  contractStart: ['sozlesme baslangic tarihi', 'sozlesme baslangic'],
  contractEnd: ['sozlesme bitis tarihi', 'sozlesme bitis'],
  installYear: ['montaj yili'],
  brand: ['marka'],
  maintenanceTech: ['bakim personeli', 'bakim teknisyeni'],
  faultTech: ['ariza personeli', 'ariza teknisyeni'],
  periodicDate: ['periyodik kontrol tarihi'],
  periodicReport: ['periyodik kontrol raporu'],
  detection: ['tespit raporu'],
  externalId: ['asansor liftdesk kimlik no', 'liftdesk kimlik no'],
  customerEmail: ['musteri e-mail', 'musteri e-posta'],
} as const;

/** Dosyanın içeriğine göre türünü bulur (müşteri listesi mi, asansör listesi mi). */
export function detectKind(t: Table): 'customers' | 'elevators' | null {
  if (t.headers.includes('asansor adi')) return 'elevators';
  if (CUSTOMER_COLS.name.some((h) => t.headers.includes(h))) return 'customers';
  return null;
}

const TYPE_MAP: Record<string, ElevatorType> = {
  'insan asansoru': 'PASSENGER',
  'yuk asansoru': 'FREIGHT',
  'sedye asansoru': 'STRETCHER',
  'hidrolik asansor': 'HYDRAULIC',
  'makina dairesiz asansor': 'MRL',
  'makine dairesiz asansor': 'MRL',
  'monsarj asansor': 'GOODS_PASSENGER',
  'yemek asansoru': 'DUMBWAITER',
  'arac asansoru': 'VEHICLE',
  'engelli asansoru': 'PLATFORM',
  'engelli platformu': 'PLATFORM',
  'yuruyen merdiven': 'ESCALATOR',
  'yuruyen bant': 'ESCALATOR',
};
const LABEL_MAP: Record<string, LabelColor> = { yesil: 'GREEN', mavi: 'BLUE', sari: 'YELLOW', kirmizi: 'RED', yok: 'NONE', '': 'NONE' };

const str = (v: Cell | undefined): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};
const orNull = (s: string) => (s ? s : null);
const yes = (v: Cell | undefined, fallback: boolean) => {
  const s = searchKey(str(v));
  if (!s) return fallback;
  return ['evet', 'e', 'true', '1', 'var', 'x'].includes(s);
};

function pick<K extends string>(row: Record<string, Cell>, cols: Record<K, readonly string[]>, key: K): Cell | undefined {
  for (const h of cols[key]) if (h in row) return row[h];
  return undefined;
}

export function buildPlan(customersTable: Table | null, elevatorsTable: Table | null, opts: { today?: Date } = {}): ImportPlan {
  const warnings: ImportWarning[] = [];
  let skippedRows = 0;
  const thisYear = (opts.today ?? new Date()).getFullYear();

  const date = (v: Cell | undefined, file: ImportWarning['file'], row: number, field: string): string | null => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const s = str(v);
    if (!s) return null;
    const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{1,4})$/.exec(s) ?? null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    let y: number, mo: number, d: number;
    if (m) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    else if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else {
      warnings.push({ code: 'INVALID_DATE', file, row, params: { field, value: s } });
      return null;
    }
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (y < 1950 || y > 2100 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      warnings.push({ code: 'INVALID_DATE', file, row, params: { field, value: s } });
      return null;
    }
    return dt.toISOString().slice(0, 10);
  };
  const int = (v: Cell | undefined, file: ImportWarning['file'], row: number, field: string, min: number, max: number): number | null => {
    const s = str(v);
    if (!s) return null;
    // "1.000" (Türkçe binlik) → 1000; kural parseDecimalInput ile aynı.
    const normalized = typeof v === 'number' ? null : parseDecimalInput(s);
    const n = typeof v === 'number' ? v : normalized === null ? NaN : Number(normalized);
    if (!Number.isFinite(n) || Math.round(n) < min || Math.round(n) > max) {
      warnings.push({ code: 'INVALID_NUMBER', file, row, params: { field, value: s } });
      return null;
    }
    return Math.round(n);
  };
  /**
   * Tutar hücresi (Türkçe biçim esas, kayan nokta yok): "1.500" → 1500.00, "1.500,00" → 1500.00, "1500,5" → 1500.50,
   * "1.500 TL" / "₺1.500" de okunur; sayı hücresi en fazla 10 haneyle metne çevrilir. Okunamayan, eksi veya kuruştan fazla
   * haneli tutar boş bırakılır ve önizlemede satır uyarısı olur. Yalnız virgüllü ve virgülden sonra tam 3 hane ("1,500")
   * Türkçede 1,5, İngilizcede 1500 demek olabilir: tahmin edilmez, uyarıyla boş bırakılır.
   */
  const price = (v: Cell | undefined, file: ImportWarning['file'], row: number, name: string, field: string): string | null => {
    const s = str(v);
    if (!s) return null;
    let n: string | null = null;
    if (typeof v === 'number') n = Number.isFinite(v) && v >= 0 ? fxText(fx(v), 10) : null;
    else {
      const t = s.replace(/[\s ₺]/g, '').replace(/(TL|TRY)$/i, '');
      if (/^\d{1,3},\d{3}$/.test(t)) {
        warnings.push({ code: 'AMBIGUOUS_PRICE', file, row, params: { name, value: s, field } });
        return null;
      }
      n = parseDecimalInput(t);
    }
    if (n === null || fractionDigits(n) > MONEY_SCALE) {
      warnings.push({ code: 'INVALID_PRICE', file, row, params: { name, value: s, field } });
      return null;
    }
    return fxText(fx(n));
  };
  /** Aktarılamayan değer kaybolmasın: kaydın notuna yazılır (ör. "444 3332", ikinci e-posta). */
  const phone = (v: Cell | undefined, file: ImportWarning['file'], row: number, name: string, notes: string[]) => {
    const s = str(v);
    if (!s) return null;
    const p = normalizePhone(s);
    if (!p) {
      warnings.push({ code: 'INVALID_PHONE', file, row, params: { name, value: s } });
      notes.push(`Telefon: ${s}`);
    }
    return p;
  };
  const email = (v: Cell | undefined, file: ImportWarning['file'], row: number, name: string, notes: string[]) => {
    const parts = str(v).toLowerCase().split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return null;
    const valid = parts.filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    if (valid.length !== 1 || parts.length !== 1) {
      warnings.push({ code: 'INVALID_EMAIL', file, row, params: { name, value: parts.join(', ') } });
      const rest = parts.filter((e) => e !== valid[0]);
      if (rest.length) notes.push(`E-posta: ${rest.join(', ')}`);
    }
    return valid[0] ?? null;
  };

  /** Gerçek cari kodu mu? Boş veya yalnızca "P" ise firmayı tanımlamaz. */
  const realCode = (code: string) => (code && searchKey(code) !== 'p' ? code : null);
  const customerKey = (code: string, name: string) => (realCode(code) ? `c:${code.toLowerCase()}` : `n:${searchKey(name)}`);

  // ---- 1) Müşteri satırları → cari grupları
  const customers = new Map<string, PlannedCustomer & { names: string[]; noteList: string[] }>();
  for (const r of customersTable?.rows ?? []) {
    const name = str(pick(r, CUSTOMER_COLS, 'name'));
    const code = str(pick(r, CUSTOMER_COLS, 'code'));
    if (!name) {
      skippedRows++;
      warnings.push({ code: 'MISSING_NAME', file: 'customers', row: r.__row, params: { code } });
      continue;
    }
    const key = customerKey(code, name);
    const existing = customers.get(key);
    if (existing) {
      existing.rows.push(r.__row);
      existing.names.push(name);
      existing.data.contactName ??= orNull(str(pick(r, CUSTOMER_COLS, 'contact')));
      existing.data.phone ??= phone(pick(r, CUSTOMER_COLS, 'phone'), 'customers', r.__row, name, existing.noteList);
      existing.data.email ??= email(pick(r, CUSTOMER_COLS, 'email'), 'customers', r.__row, name, existing.noteList);
      existing.data.city ??= orNull(str(pick(r, CUSTOMER_COLS, 'city')));
      continue;
    }
    if (code && !realCode(code)) warnings.push({ code: 'PLACEHOLDER_CODE', file: 'customers', row: r.__row, params: { name, code } });
    const noteList: string[] = code && !realCode(code) ? [`Liftdesk cari kodu: ${code}`] : [];
    customers.set(key, {
      ref: `ld:${key}`,
      rows: [r.__row],
      names: [name],
      noteList,
      data: {
        name,
        code: realCode(code),
        contactName: orNull(str(pick(r, CUSTOMER_COLS, 'contact'))),
        phone: phone(pick(r, CUSTOMER_COLS, 'phone'), 'customers', r.__row, name, noteList),
        email: email(pick(r, CUSTOMER_COLS, 'email'), 'customers', r.__row, name, noteList),
        city: orNull(str(pick(r, CUSTOMER_COLS, 'city'))),
        smsEnabled: yes(pick(r, CUSTOMER_COLS, 'sms'), true),
        emailEnabled: yes(pick(r, CUSTOMER_COLS, 'sendEmail'), true),
        addVat: yes(pick(r, CUSTOMER_COLS, 'addVat'), true),
        eInvoice: yes(pick(r, CUSTOMER_COLS, 'eInvoice'), false),
        notes: null,
      },
      buildings: [],
    });
  }
  for (const c of customers.values()) {
    if (c.names.length > 1) {
      c.data.name = mergedName(c.names);
      c.noteList.unshift(`Liftdesk'te aynı cari kodlu ayrı kayıtlar: ${c.names.join('; ')}`);
      warnings.push({ code: 'MERGED_SAME_CODE', file: 'customers', row: c.rows[0]!, params: { code: c.data.code ?? '', names: c.names.join(' · ') } });
    }
  }

  // ---- 2) Asansör satırları → bina grupları
  type BuildingDraft = PlannedBuilding & { nameKey: string; addrKey: string; regions: string[]; noteList: string[] };
  const buildingsByCustomer = new Map<string, BuildingDraft[]>();
  const identitySeen = new Map<string, number>();

  for (const r of elevatorsTable?.rows ?? []) {
    const name = str(pick(r, ELEVATOR_COLS, 'name'));
    const buildingName = str(pick(r, ELEVATOR_COLS, 'building')) || name;
    if (!name) {
      skippedRows++;
      warnings.push({ code: 'MISSING_NAME', file: 'elevators', row: r.__row, params: { code: str(pick(r, ELEVATOR_COLS, 'code')) } });
      continue;
    }
    const code = str(pick(r, ELEVATOR_COLS, 'code'));
    const ckey = customerKey(code, buildingName);
    let customer = customers.get(ckey);
    if (!customer) {
      warnings.push({ code: 'CUSTOMER_FROM_ELEVATOR', file: 'elevators', row: r.__row, params: { name: buildingName, code } });
      const noteList: string[] = code && !realCode(code) ? [`Liftdesk cari kodu: ${code}`] : [];
      customer = {
        ref: `ld:${ckey}`,
        rows: [],
        names: [buildingName],
        noteList,
        data: {
          name: buildingName,
          code: realCode(code),
          contactName: orNull(str(pick(r, ELEVATOR_COLS, 'manager'))),
          phone: null,
          email: email(pick(r, ELEVATOR_COLS, 'customerEmail'), 'elevators', r.__row, buildingName, noteList),
          city: null,
          smsEnabled: true,
          emailEnabled: true,
          addVat: true,
          eInvoice: false,
          notes: null,
        },
        buildings: [],
      };
      customers.set(ckey, customer);
    }

    const address = str(pick(r, ELEVATOR_COLS, 'fullAddress')) || str(pick(r, ELEVATOR_COLS, 'address'));
    const nameKey = searchKey(buildingName);
    const addrKey = searchKey(address);
    const list = buildingsByCustomer.get(ckey) ?? [];
    buildingsByCustomer.set(ckey, list);
    let building = list.find((b) => b.nameKey === nameKey && b.addrKey === addrKey);
    if (!building) {
      building = {
        ref: `${customer.ref}:b:${nameKey}|${addrKey}`,
        nameKey,
        addrKey,
        regions: [],
        noteList: [],
        data: {
          name: buildingName,
          region: null,
          city: customer.data.city,
          address: orNull(address),
          managerName: null,
          managerPhone: null,
          notes: null,
        },
        elevators: [],
      };
      list.push(building);
    }
    const region = str(pick(r, ELEVATOR_COLS, 'region'));
    if (region) building.regions.push(region);
    building.data.managerName ??= orNull(str(pick(r, ELEVATOR_COLS, 'manager')));
    if (!building.data.managerPhone) {
      const raw = str(pick(r, ELEVATOR_COLS, 'managerPhone'));
      if (!building.noteList.includes(`Telefon: ${raw}`)) building.data.managerPhone = phone(raw, 'elevators', r.__row, name, building.noteList);
    }

    const typeText = str(pick(r, ELEVATOR_COLS, 'type'));
    let type: ElevatorType = TYPE_MAP[searchKey(typeText)] ?? 'OTHER';
    if (!typeText) type = 'PASSENGER';
    else if (type === 'OTHER') warnings.push({ code: 'UNKNOWN_TYPE', file: 'elevators', row: r.__row, params: { name, value: typeText } });

    const driveText = searchKey(str(pick(r, ELEVATOR_COLS, 'drive')));
    const driveType: DriveType | null = driveText.includes('hidrolik')
      ? 'HYDRAULIC'
      : driveText.includes('dairesiz')
        ? 'TRACTION_MRL'
        : driveText.includes('daireli') || driveText.includes('halat') || driveText.includes('elektrik')
          ? 'TRACTION_MR'
          : type === 'HYDRAULIC'
            ? 'HYDRAULIC'
            : type === 'MRL'
              ? 'TRACTION_MRL'
              : null;

    const labelText = searchKey(str(pick(r, ELEVATOR_COLS, 'label')));
    const identityNo = orNull(str(pick(r, ELEVATOR_COLS, 'identityNo')));
    if (identityNo) {
      const first = identitySeen.get(identityNo);
      if (first) warnings.push({ code: 'DUPLICATE_IDENTITY_NO', file: 'elevators', row: r.__row, params: { name, value: identityNo, firstRow: String(first) } });
      else identitySeen.set(identityNo, r.__row);
    }
    const externalId = str(pick(r, ELEVATOR_COLS, 'externalId'));
    const maintenancePrice = price(pick(r, ELEVATOR_COLS, 'price'), 'elevators', r.__row, name, 'maintenancePrice');
    const ref = externalId ? `ld:e:${externalId}` : `${building.ref}:e:${searchKey(name)}`;

    building.elevators.push({
      ref,
      row: r.__row,
      data: {
        name,
        type,
        driveType,
        identityNo,
        brand: orNull(str(pick(r, ELEVATOR_COLS, 'brand'))),
        installYear: int(pick(r, ELEVATOR_COLS, 'installYear'), 'elevators', r.__row, 'installYear', 1900, thisYear + 1),
        capacityKg: int(pick(r, ELEVATOR_COLS, 'capacity'), 'elevators', r.__row, 'capacityKg', 0, 100_000),
        stopCount: int(pick(r, ELEVATOR_COLS, 'stops'), 'elevators', r.__row, 'stopCount', 0, 300),
        labelColor: LABEL_MAP[labelText] ?? 'NONE',
        labelDate: date(pick(r, ELEVATOR_COLS, 'labelDate'), 'elevators', r.__row, 'labelDate'),
        labelValidUntil: date(pick(r, ELEVATOR_COLS, 'labelValidUntil'), 'elevators', r.__row, 'labelValidUntil'),
        detectionReportDone: searchKey(str(pick(r, ELEVATOR_COLS, 'detection'))) === 'yapildi',
      },
      maintenanceTechnicianName: orNull(str(pick(r, ELEVATOR_COLS, 'maintenanceTech'))),
      faultTechnicianName: orNull(str(pick(r, ELEVATOR_COLS, 'faultTech'))),
      importData: {
        source: 'liftdesk',
        liftdeskId: externalId || null,
        maintenancePrice,
        nextMaintenanceDate: date(pick(r, ELEVATOR_COLS, 'nextMaintenance'), 'elevators', r.__row, 'nextMaintenanceDate'),
        previousMaintenanceDate: date(pick(r, ELEVATOR_COLS, 'prevMaintenance'), 'elevators', r.__row, 'previousMaintenanceDate'),
        contractStart: date(pick(r, ELEVATOR_COLS, 'contractStart'), 'elevators', r.__row, 'contractStart'),
        contractEnd: date(pick(r, ELEVATOR_COLS, 'contractEnd'), 'elevators', r.__row, 'contractEnd'),
        periodicInspectionDate: date(pick(r, ELEVATOR_COLS, 'periodicDate'), 'elevators', r.__row, 'periodicInspectionDate'),
        periodicInspectionReport: orNull(str(pick(r, ELEVATOR_COLS, 'periodicReport'))),
        customerEmail: orNull(str(pick(r, ELEVATOR_COLS, 'customerEmail'))),
      },
    });
  }

  // Adressiz bina, aynı adlı tek adresli binaya katılır.
  for (const list of buildingsByCustomer.values()) {
    for (const empty of list.filter((b) => !b.addrKey)) {
      const same = list.filter((b) => b !== empty && b.addrKey && b.nameKey === empty.nameKey);
      if (same.length === 1) {
        same[0]!.elevators.push(...empty.elevators);
        same[0]!.regions.push(...empty.regions);
        same[0]!.data.managerName ??= empty.data.managerName;
        same[0]!.data.managerPhone ??= empty.data.managerPhone;
        same[0]!.noteList.push(...empty.noteList.filter((n) => !same[0]!.noteList.includes(n)));
        list.splice(list.indexOf(empty), 1);
      }
    }
  }

  const result: PlannedCustomer[] = [];
  let buildingCount = 0;
  let elevatorCount = 0;
  for (const [key, c] of customers) {
    const { names: _n, noteList, ...rest } = c;
    rest.data.notes = noteList.length ? noteList.join('\n') : null;
    const buildings = (buildingsByCustomer.get(key) ?? []).map(({ nameKey: _a, addrKey: _b, regions, noteList: bn, ...b }) => ({
      ...b,
      data: { ...b.data, region: mostCommon(regions), notes: bn.length ? bn.join('\n') : null },
    }));
    buildingCount += buildings.length;
    elevatorCount += buildings.reduce((n, b) => n + b.elevators.length, 0);
    result.push({ ...rest, buildings });
  }
  return { customers: result, warnings, counts: { customers: result.length, buildings: buildingCount, elevators: elevatorCount, skippedRows } };
}

/** Aynı kodlu farklı adlar: ortak baştaki kelimeler (en az 2 kelime) ya da en kısa ad. */
export function mergedName(names: string[]): string {
  const words = names.map((n) => n.split(/\s+/));
  const common: string[] = [];
  for (let i = 0; i < words[0]!.length; i++) {
    const w = words[0]![i]!;
    if (words.every((ws) => ws[i] && searchKey(ws[i]) === searchKey(w))) common.push(w);
    else break;
  }
  const prefix = common.join(' ').replace(/[\s\-–,:]+$/, '');
  if (common.length >= 2 && prefix.length >= 6) return prefix;
  return [...names].sort((a, b) => a.length - b.length)[0]!;
}

function mostCommon(values: string[]): string | null {
  if (!values.length) return null;
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
}

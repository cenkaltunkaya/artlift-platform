import type { CheckResult, FaultCause, RunState, StockUnit } from '@artlift/shared';
import type { LocalDb, OutboxFile } from '../offline/types';
import { newClientId } from '../lib/ids';
import type { Signature } from '../lib/signature-png';

/** Formdaki parça: listeden seçildiyse materialId (stoktan düşer); elle yazıldıysa yalnız ad. Fiyat YOK. */
export type DraftPart = { materialId?: string | null; name: string; quantity: number; unit?: StockUnit | null };

/**
 * Telefonda saklanan form taslağı: çekim olmasa, uygulama kapansa da kaybolmaz. Fotoğraflar taslak oluşturulurken
 * verilen `clientId` klasöründe durur; "Tamamla"da aynı kimlik kuyruk kaydına geçer (dosya taşınmaz).
 */
export type Draft = {
  clientId: string;
  answers: Record<string, CheckResult>;
  faultyItems: string[];
  runState: RunState | null;
  cause: FaultCause | null;
  parts: DraftPart[];
  note: string;
  photos: OutboxFile[];
  signerName: string;
  /** Parmakla atılan imza (çizgiler); gönderimde PNG'ye çevrilir (`field/signature-file.ts`). */
  signature: Signature | null;
  signatureMissingReason: string;
  managerInformed: boolean;
  closeWithPendingParts: boolean;
  /** Ar-Ge tur 6 kalanları: kapanış formuna eklenmiş onaylar (talep/teklif kimliği); her onay bir kez eklenir. */
  approvedPrefill?: string[];
};

export const emptyDraft = (): Draft => ({
  clientId: newClientId(),
  answers: {},
  faultyItems: [],
  runState: null,
  cause: null,
  parts: [],
  note: '',
  photos: [],
  signerName: '',
  signature: null,
  signatureMissingReason: '',
  managerInformed: false,
  closeWithPendingParts: false,
});

const key = (kind: string, id: string) => `draft:${kind}:${id}`;

export async function loadDraft(db: LocalDb, kind: string, id: string): Promise<Draft> {
  const raw = await db.getMeta(key(kind, id));
  if (!raw) return emptyDraft();
  try {
    return { ...emptyDraft(), ...(JSON.parse(raw) as Partial<Draft>) };
  } catch {
    return emptyDraft();
  }
}

export { withApprovedParts } from './approved-parts';

export const saveDraft = (db: LocalDb, kind: string, id: string, d: Draft) => db.setMeta(key(kind, id), JSON.stringify(d));
export const clearDraft = (db: LocalDb, kind: string, id: string) => db.setMeta(key(kind, id), null);

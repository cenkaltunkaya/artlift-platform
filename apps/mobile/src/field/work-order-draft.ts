import { useEffect, useState } from 'react';
import { newClientId } from '../lib/ids';
import type { LocalDb, OutboxFile } from '../offline/types';
import type { DraftPart } from './drafts';
import type { InspectionDraft } from './work-order';

/**
 * mobil-06 — iş emri ekranının kaydedilmemiş girdileri (muayene cevapları, seçilen parçalar, ek iş metni ve fotoğrafları):
 * ekrandan çıkınca ya da uygulama kapanınca kaybolmaz. Alan adları çıkış uyarısının ("yarım form") tanıdığı adlardır.
 * Her bölümün kendi tekil kimliği taslaktadır: kayıt kuyruğa girip taslak silinmeden uygulama kapanırsa ikinci kez eklenmez.
 */
export type WorkOrderDraft = {
  answers: InspectionDraft;
  answersId: string;
  parts: DraftPart[];
  partsId: string;
  /** Ek iş metni ve fotoğrafları (fotoğraflar `extraId` klasöründe). */
  note: string;
  photos: OutboxFile[];
  extraId: string;
};

export const emptyWorkOrderDraft = (): WorkOrderDraft => ({ answers: {}, answersId: newClientId(), parts: [], partsId: newClientId(), note: '', photos: [], extraId: newClientId() });
export const workOrderDraftKey = (id: string) => `draft:workOrderField:${id}`;

const hasWork = (d: WorkOrderDraft) => Object.keys(d.answers).length > 0 || d.parts.length > 0 || !!d.note.trim() || d.photos.length > 0;

export async function loadWorkOrderDraft(db: Pick<LocalDb, 'getMeta'>, id: string): Promise<WorkOrderDraft> {
  try {
    return { ...emptyWorkOrderDraft(), ...(JSON.parse((await db.getMeta(workOrderDraftKey(id))) ?? '{}') as Partial<WorkOrderDraft>) };
  } catch {
    return emptyWorkOrderDraft();
  }
}
export const saveWorkOrderDraft = (db: Pick<LocalDb, 'setMeta'>, id: string, d: WorkOrderDraft) => db.setMeta(workOrderDraftKey(id), hasWork(d) ? JSON.stringify(d) : null);

export function useWorkOrderDraft(db: LocalDb, id: string) {
  const [state, setState] = useState<{ id: string; d: WorkOrderDraft } | null>(null);
  useEffect(() => {
    let live = true;
    void loadWorkOrderDraft(db, id).then((d) => live && setState({ id, d }));
    return () => {
      live = false;
    };
  }, [db, id]);
  useEffect(() => {
    if (state) void saveWorkOrderDraft(db, state.id, state.d);
  }, [db, state]);
  const patch = (p: Partial<WorkOrderDraft>) => setState((s) => (s ? { ...s, d: { ...s.d, ...p } } : s));
  return { draft: state?.id === id ? state.d : null, patch };
}

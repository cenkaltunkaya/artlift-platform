'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/** Panodan verilecek iş: arıza (`/faults/:id/assign`) ya da bakım (`/maintenance/plan` + technicianId). */
export type AssignJob = { kind: 'fault' | 'maintenance'; id: string; label: string; ownerId: string | null };
export type AssignTarget = { id: string; name: string; onLeave: boolean };
/** Kaydı bekleyen ya da kaydedilen atama: pano bu kişiyi işin sahibi gibi gösterir. */
export type Overlay = { kind: AssignJob['kind']; toId: string; saving: boolean; seq: number };

/** Geri al süresi (docs/01 "Ar-Ge tur 10 — ikinci adım"). */
export const UNDO_MS = 5000;

type Pending = { job: AssignJob; to: AssignTarget; timer: ReturnType<typeof setTimeout>; warned: boolean; seq: number };

const keyOf = (j: { kind: AssignJob['kind']; id: string }) => `${j.kind}:${j.id}`;
const request = (p: { job: AssignJob; to: AssignTarget }) =>
  p.job.kind === 'fault' ? { path: `/faults/${p.job.id}/assign`, body: { userId: p.to.id } } : { path: '/maintenance/plan', body: { ids: [p.job.id], technicianId: p.to.id } };

/**
 * Dağıtım panosunda atama (ikinci adım). Yeni atama kuralı yok: var olan uçlar çağrılır. Atama 5 sn bekletilir;
 * "Geri al" basılırsa hiç kaydedilmez (havuza geri koyan bir uç yok, yanlış kişiye bildirim de gitmez). Toast ✕ ile
 * kapanınca, sayfadan çıkılınca ya da sekme kapanırken bekleyen atama hemen kaydedilir.
 */
export function useBoardAssign({ leaveWarningFor }: { leaveWarningFor: (job: AssignJob, to: AssignTarget) => string | null }) {
  const t = useTranslations('dispatch.assign');
  const tw = useTranslations('staff.warning');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const pending = useRef(new Map<string, Pending>());
  const seq = useRef(0);
  const [overlay, setOverlay] = useState<Record<string, Overlay>>({});

  // Bu arada aynı iş yeniden bırakıldıysa (yeni sıra) yeni bindirme korunur.
  const dropOverlay = useCallback((key: string, s: number) => setOverlay((o) => (o[key]?.seq === s ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)) : o)), []);

  const commit = useCallback(
    async (key: string) => {
      const p = pending.current.get(key);
      if (!p) return;
      clearTimeout(p.timer);
      pending.current.delete(key);
      setOverlay((o) => ({ ...o, [key]: { kind: p.job.kind, toId: p.to.id, saving: true, seq: p.seq } }));
      toast.dismiss(key);
      const { path, body } = request(p);
      try {
        if (p.job.kind === 'fault') {
          const r = await post<{ warnings?: string[] }>(path, body);
          if (r?.warnings?.includes('ASSIGNEE_ON_LEAVE') && !p.warned) toast.warning(tw('ASSIGNEE_ON_LEAVE'));
        } else {
          const r = await post<{ updated: number }>(path, body);
          if (!r?.updated) toast.error(t('notSaved', { job: p.job.label }));
        }
      } catch (e) {
        toast.error(e instanceof ApiError ? `${t('notSaved', { job: p.job.label })} ${errorText(e)}` : t('notSaved', { job: p.job.label }));
      } finally {
        await Promise.all([qc.invalidateQueries({ queryKey: ['dispatch'] }), qc.invalidateQueries({ queryKey: p.job.kind === 'fault' ? ['faults'] : ['maintenance'] })]);
        dropOverlay(key, p.seq);
      }
    },
    [qc, t, tw, errorText, dropOverlay],
  );

  const undo = useCallback(
    (key: string) => {
      const p = pending.current.get(key);
      if (!p) {
        toast.message(t('tooLate'));
        return;
      }
      clearTimeout(p.timer);
      pending.current.delete(key);
      dropOverlay(key, p.seq);
      toast.success(t('undone', { job: p.job.label }));
    },
    [t, dropOverlay],
  );

  const assign = useCallback(
    (job: AssignJob, to: AssignTarget) => {
      const key = keyOf(job);
      const prev = pending.current.get(key);
      if (prev) clearTimeout(prev.timer);
      // Şu anki (kayıtlı) sahibine bırakmak: bekleyen varsa onu geri alır, yoksa bir şey yapmaz.
      if (to.id === job.ownerId) {
        if (prev) undo(key);
        return;
      }
      const warning = leaveWarningFor(job, to);
      const s = ++seq.current;
      const timer = setTimeout(() => void commit(key), UNDO_MS);
      pending.current.set(key, { job, to, timer, warned: !!warning, seq: s });
      setOverlay((o) => ({ ...o, [key]: { kind: job.kind, toId: to.id, saving: false, seq: s } }));
      toast(t('done', { job: job.label, name: to.name }), {
        id: key,
        duration: UNDO_MS,
        description: warning ?? undefined,
        action: { label: t('undo'), onClick: () => undo(key) },
        // ✕ ile kapatma: beklemeden kaydet (geri alma yalnız "Geri al" ile).
        onDismiss: () => void commit(key),
      });
    },
    [commit, undo, leaveWarningFor, t],
  );

  const commitRef = useRef(commit);
  commitRef.current = commit;

  // Sayfadan çıkınca bekleyenler hemen kaydedilir; sekme kapanırken keepalive ile gönderilir.
  useEffect(() => {
    const map = pending.current;
    const onHide = () => {
      for (const [key, p] of map) {
        clearTimeout(p.timer);
        map.delete(key);
        const { path, body } = request(p);
        void fetch(`/api/v1${path}`, {
          method: 'POST',
          credentials: 'include',
          keepalive: true,
          headers: { 'x-requested-with': 'artlift', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }).catch(() => undefined);
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      for (const key of [...map.keys()]) void commitRef.current(key);
    };
  }, []);

  return { assign, overlay };
}

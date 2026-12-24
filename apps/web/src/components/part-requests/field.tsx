'use client';
import { PART_REQUEST_PHOTO_MAX } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CloudUpload, LogOut, PackagePlus, Send, Undo2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { PartsCard, PhotosCard } from '@/components/field/form-parts';
import { PartsSteps, requestSteps } from '@/components/faults/parts-progress';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { WaitingToSend } from '@/components/offline-hint';
import { offlineToast } from '@/lib/offline';
import { submitAction, usePendingActions } from '@/lib/field-actions';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import type { FaultDetail } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import {
  clearPartRequestDraft,
  emptyPartRequestDraft,
  flushPartRequests,
  loadPartRequestDraft,
  OPEN_REQUEST,
  PART_REQUEST_TONE,
  savePartRequestDraft,
  submitPartRequest,
  usePartRequestQueue,
  type FieldPartRequest,
  type PartRequestDraft,
} from '@/lib/part-requests';
import { useStockFormat } from '@/lib/stock';

/** Talep satırlarının kısa özeti: "Kapı dedektörü × 1, Kontak × 2" (fiyatsız). */
function LinesText({ lines }: { lines: { name: string; quantity: number; unit?: string | null }[] }) {
  const f = useStockFormat();
  return (
    <span className="block text-sm">{lines.map((l) => `${l.name} × ${f.qty(l.quantity)}`).join(', ')}</span>
  );
}

/**
 * Saha arıza ekranında parça talepleri: durum canlı görünür (Fiyat bekliyor → Müşteriye gönderildi →
 * Onaylandı / Reddedildi), fiyatlanmamış talep geri çekilir, çekimsiz bekleyenler "Çekim gelince gönderilecek"
 * yazar. Teknisyen hiçbir yerde fiyat görmez (sunucu da fiyatsız görünüm döner).
 */
export function FieldPartRequestsCard({
  f,
  canAdd,
  onAdd,
}: {
  f: FaultDetail;
  /** Sahada (varış yapılmış, kendisine atanmış) iken "Parça ekle" ve "Sonra döneceğim" görünür. */
  canAdd: boolean;
  onAdd: () => void;
}) {
  const t = useTranslations('partRequests.field');
  const ts = useTranslations('partRequests.status');
  const d = useDate();
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const queued = usePartRequestQueue(f.id);
  const to = useTranslations('offline');
  const withdrawing = usePendingActions().filter((o) => o.kind === 'partWithdraw');
  const requests = f.partRequests ?? [];

  // Çekim gelince bekleyen talepler bir kez gönderilir (aynı clientId ikinci talep açmaz).
  useEffect(() => {
    const flush = async () => {
      const n = await flushPartRequests();
      if (n) {
        toast.success(t('sentLater', { count: n }));
        void qc.invalidateQueries({ queryKey: ['faults'] });
      }
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [qc, t]);

  const withdraw = (r: FieldPartRequest) =>
    confirm({
      title: t('withdraw'),
      description: t('withdrawConfirm'),
      confirmLabel: t('withdraw'),
      danger: true,
      run: async () => {
        try {
          const res = await submitAction({ kind: 'partWithdraw', path: `/fault-part-requests/${r.id}/withdraw`, body: { reason: '' }, label: f.number, refId: r.id });
          if (res.queued) toast.warning(to('queued'));
          else toast.success(t('withdrawn'));
        } catch (e) {
          toast.error(errorText(e));
        } finally {
          void qc.invalidateQueries({ queryKey: ['faults'] });
        }
      },
    });

  const hasOpen = requests.some((r) => OPEN_REQUEST.includes(r.status)) || queued.length > 0;
  const leave = () =>
    confirm({
      title: t('leave'),
      description: t('leaveConfirm'),
      confirmLabel: t('leave'),
      run: async () => {
        try {
          const res = await submitAction({ kind: 'leaveSite', path: `/faults/${f.id}/leave-site`, body: { at: new Date().toISOString() }, label: f.number, refId: f.id });
          if (res.queued) offlineToast(to('queued'));
          else toast.success(t('left'));
          void qc.invalidateQueries({ queryKey: ['faults'] });
          router.replace('/field/faults');
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });

  if (!canAdd && !requests.length && !queued.length) return null;

  return (
    <Card>
      {dialog}
      <CardHeader icon={<PackagePlus />} title={t('title')} description={canAdd ? t('hint') : undefined} />
      <div className="flex flex-col gap-3 p-4">
        {queued.map((op) => (
          <div
            key={op.clientId}
            className="flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning-soft/50 p-3"
          >
            <Badge tone="warning" className="self-start">
              <CloudUpload className="size-3.5" aria-hidden />
              {t('queued')}
            </Badge>
            <LinesText lines={op.parts} />
          </div>
        ))}
        {requests.map((r) => (
          <div
            key={r.id}
            className="flex flex-col gap-1.5 rounded-lg border border-line p-3"
            data-testid="part-request"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={PART_REQUEST_TONE[r.status]}>{ts(r.status)}</Badge>
              <span className="text-[13px] text-muted">{d.dateTime(r.requestedAt)}</span>
            </div>
            <LinesText lines={r.lines} />
            {(() => {
              const steps = requestSteps(r.status);
              return steps && <PartsSteps steps={steps} />;
            })()}
            {r.status === 'APPROVED' ? (
              <Alert tone="success">{t('statusHint.APPROVED')}</Alert>
            ) : r.status === 'REJECTED' ? (
              <Alert tone="danger">{t('statusHint.REJECTED')}</Alert>
            ) : (
              <p className="text-[13px] text-muted">{t(`statusHint.${r.status}`)}</p>
            )}
            {r.note && <p className="text-[13px] whitespace-pre-wrap">{r.note}</p>}
            {withdrawing.some((o) => o.refId === r.id) ? (
              <WaitingToSend text={to('withdrawWaiting')} />
            ) : r.status === 'AWAITING_PRICE' && canAdd && (
              <Button variant="ghost" size="sm" className="h-10 self-start" onClick={() => withdraw(r)}>
                <Undo2 className="size-4" aria-hidden />
                {t('withdraw')}
              </Button>
            )}
          </div>
        ))}
        {canAdd && (
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="secondary" className="h-12 text-base" onClick={onAdd}>
              <PackagePlus className="size-5" aria-hidden />
              {t('add')}
            </Button>
            {hasOpen && (
              <Button variant="secondary" className="h-12 text-base" onClick={leave}>
                <LogOut className="size-5 rtl:-scale-x-100" aria-hidden />
                {t('leave')}
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * "Parça ekle" → parça seç (araç stoğu önce; listede yoksa elle yazılır) + adet + kısa not + en fazla 3 fotoğraf →
 * "Onaya gönder". Zorunlu olan yalnızca en az bir parça. Taslak telefonda saklanır; çekim yoksa talep kuyrukta bekler.
 */
export function PartRequestComposer({ f, onClose }: { f: FaultDetail; onClose: () => void }) {
  const t = useTranslations('partRequests.field');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [draft, setDraft] = useState<PartRequestDraft>(
    () => loadPartRequestDraft(f.id) ?? emptyPartRequestDraft(),
  );
  const [storageFull, setStorageFull] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setStorageFull(!savePartRequestDraft(f.id, draft));
  }, [f.id, draft]);
  const update = (p: Partial<PartRequestDraft>) => setDraft((x) => ({ ...x, ...p }));
  const ready = draft.parts.length > 0;
  // Açılınca form ekranın başına gelir (telefonda tek elle: başlık ve parça arama hemen görünür).
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  const send = async () => {
    setBusy(true);
    try {
      const r = await submitPartRequest(
        f.id,
        { ...draft, photos: draft.photos.slice(0, PART_REQUEST_PHOTO_MAX) },
        elevatorLabel(f.elevator),
      );
      clearPartRequestDraft(f.id);
      if (r.queued) toast.warning(t('queuedToast'));
      else toast.success(t('sent'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    clearPartRequestDraft(f.id);
    onClose();
  };

  return (
    <div className="flex scroll-mt-20 flex-col gap-5 pb-36" ref={top}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('composeTitle')}</h2>
          <p className="text-sm text-muted">{t('composeHint')}</p>
        </div>
        <Button variant="ghost" className="size-11 shrink-0 px-0" aria-label={t('discard')} onClick={discard}>
          <X className="size-5" aria-hidden />
        </Button>
      </div>
      <PartsCard draft={draft} update={update} title={t('parts')} hint={t('partsHint')} elevatorId={f.elevator.id} />
      <Card className="p-4">
        <Field label={t('note')}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={500}
              value={draft.note}
              placeholder={t('notePlaceholder')}
              onChange={(e) => update({ note: e.target.value })}
            />
          )}
        </Field>
      </Card>
      <PhotosCard draft={draft} update={update} storageFull={storageFull} />
      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 flex flex-col items-center border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div className="flex flex-col gap-1.5">
          {!ready && <p className="text-center text-[13px] text-muted">{t('needPart')}</p>}
          <Button className="h-12 w-full text-base" disabled={!ready} loading={busy} onClick={send}>
            <Send className="size-5 rtl:-scale-x-100" aria-hidden />
            {t('send')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Onaylı parçalar kapatma formuna bir kez eklenir; teknisyen taktığı kadarını bırakır. */
export function ApprovedPartsNote({ count }: { count: number }) {
  const t = useTranslations('partRequests.field');
  if (!count) return null;
  return <Alert tone="success">{t('approvedPrefilled', { count })}</Alert>;
}

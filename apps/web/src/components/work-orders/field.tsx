'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, CloudUpload, MessageSquareWarning, Send, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PartsCard } from '@/components/field/form-parts';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader } from '@/components/ui/misc';
import { emptyDraft, type FieldPartView } from '@/lib/maintenance';
import { compressImage, flushFieldQueue, useFieldQueue, type WorkOrderDetail } from '@/lib/work-orders';
import { useFieldSubmit } from './sections';

/**
 * Gönderilmeyi bekleyen saha kayıtları: çekim gelince (ve ekran açılınca) kendiliğinden gönderilir;
 * "Şimdi gönder" ile elle de denenebilir.
 */
export function SyncBanner({ workOrderId }: { workOrderId?: string }) {
  const t = useTranslations('workOrders.sync');
  const qc = useQueryClient();
  const pending = useFieldQueue(workOrderId);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const flush = async () => {
      const r = await flushFieldQueue();
      if (r.sent) toast.success(t('sent', { count: r.sent }));
      if (r.failed) toast.error(t('failed', { count: r.failed }));
      if (r.sent || r.failed) {
        void qc.invalidateQueries({ queryKey: ['work-order'] });
        void qc.invalidateQueries({ queryKey: ['work-orders'] });
      }
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [qc, t]);
  if (!pending.length) return null;
  return (
    <Alert tone="warning">
      <span className="flex flex-wrap items-center gap-2">
        <CloudUpload className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">{t('waiting', { count: pending.length })}</span>
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const r = await flushFieldQueue();
            setBusy(false);
            if (r.sent) toast.success(t('sent', { count: r.sent }));
            else if (!r.failed) toast.warning(t('stillOffline'));
            void qc.invalidateQueries({ queryKey: ['work-order'] });
          }}
        >
          {t('sendNow')}
        </Button>
      </span>
    </Alert>
  );
}

const usageKey = (id: string) => `artlift.wo-usage.${id}`;

/** Araçtan sarf malzeme kullanımı: parça seçici (aracımdakiler önce); seçim telefonda taslak olarak kalır. */
export function UsageCard({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.field');
  const submit = useFieldSubmit(w);
  const [parts, setParts] = useState<FieldPartView[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(usageKey(w.id)) ?? '[]') as FieldPartView[];
    } catch {
      return [];
    }
  });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(usageKey(w.id), JSON.stringify(parts));
    } catch {
      /* depolama dolu: seçim ekranda kalır */
    }
  }, [w.id, parts]);
  const draft = { ...emptyDraft(), parts };
  return (
    <div className="flex flex-col gap-2">
      <PartsCard draft={draft} update={(p) => p.parts && setParts(p.parts)} />
      {parts.length > 0 && (
        <Button
          className="h-12"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await submit({
              kind: 'usage',
              path: `/work-orders/${w.id}/usage`,
              method: 'POST',
              data: {
                parts: parts.map((p) => ({
                  materialId: p.materialId ?? null,
                  name: p.name,
                  quantity: String(p.quantity),
                  unit: p.unit ?? null,
                })),
              },
              label: parts.map((p) => p.name).join(', '),
            });
            setBusy(false);
            if (ok) {
              setParts([]);
              toast.success(t('usageSaved'));
            }
          }}
        >
          <Send className="size-4" aria-hidden />
          {t('saveUsage', { count: parts.length })}
        </Button>
      )}
    </div>
  );
}

const PHOTO_MAX = 5;

/** "Ek iş gerekiyor": kısa not + fotoğraf; ofis bu işe bağlı ek teklif hazırlar. */
export function ExtraWorkCard({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.field');
  const tw = useTranslations('workOrders');
  const submit = useFieldSubmit(w);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const add = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const f of [...files].slice(0, PHOTO_MAX - photos.length)) {
      try {
        next.push(await compressImage(f));
      } catch {
        toast.error(tw('photoError'));
      }
    }
    setPhotos((p) => [...p, ...next]);
    if (input.current) input.current.value = '';
  };
  return (
    <Card>
      <CardHeader title={t('extraTitle')} description={t('extraHint')} />
      <div className="flex flex-col gap-3 p-4">
        <Field label={t('extraText')}>
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
            />
          )}
        </Field>
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {photos.map((p, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p}
                  alt={tw('photoN', { n: i + 1 })}
                  className="aspect-square w-full rounded-lg object-cover"
                />
                <button
                  type="button"
                  aria-label={t('removePhoto', { n: i + 1 })}
                  onClick={() => setPhotos((ps) => ps.filter((_, j) => j !== i))}
                  className="absolute end-1 top-1 flex size-8 items-center justify-center rounded-full bg-night/70 text-white"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          className="hidden"
          onChange={(e) => void add(e.target.files)}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            className="h-12"
            disabled={photos.length >= PHOTO_MAX}
            onClick={() => input.current?.click()}
          >
            <Camera className="size-4" aria-hidden />
            {t('addPhoto')}
          </Button>
          <Button
            className="h-12"
            loading={busy}
            disabled={text.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const ok = await submit({
                kind: 'extra',
                path: `/work-orders/${w.id}/extra-work`,
                method: 'POST',
                multipart: true,
                data: { text: text.trim() },
                photos,
                label: text.trim().slice(0, 60),
              });
              setBusy(false);
              if (ok) {
                setText('');
                setPhotos([]);
                toast.success(t('extraSent'));
              }
            }}
          >
            <MessageSquareWarning className="size-4" aria-hidden />
            {t('extraSend')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

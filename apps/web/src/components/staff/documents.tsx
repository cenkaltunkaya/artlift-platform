'use client';
import { STAFF_DOCUMENT_TYPES } from '@artlift/shared';
import { Camera, FileBadge, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, EmptyState } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { compressImage } from '@/lib/maintenance';
import { useDay } from '@/lib/quotes';
import { fileUrl, type StaffDocument } from '@/lib/staff';
import { MediaLink } from '@/components/ui/media-viewer';

/** Personel belgeleri: süresi geçmiş belge kırmızı, 60 günden az kalan sarı. */
export function DocumentRows({ items }: { items: StaffDocument[] }) {
  const t = useTranslations('hr.document');
  const tt = useTranslations('staff.documentType');
  const day = useDay();
  const active = items.filter((d) => !d.archivedAt);
  if (!active.length) return <EmptyState icon={<FileBadge />} title={t('empty')} />;
  return (
    <ul className="divide-y divide-line">
      {active.map((d) => (
        <li key={d.id} className={`flex flex-col gap-1 px-4 py-3 ${d.expired ? 'bg-danger-soft/60' : ''}`}>
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block font-medium">{d.title || tt(d.type)}</span>
              <span className="block text-[0.8125rem] text-muted">
                {d.title ? `${tt(d.type)} · ` : ''}
                {d.docNo ? `${t('no', { no: d.docNo })} · ` : ''}
                {d.issuedOn ? t('issued', { date: day(d.issuedOn) }) : ''}
              </span>
            </span>
            {d.validUntil ? (
              <Badge
                tone={d.expired ? 'danger' : d.daysLeft !== null && d.daysLeft <= 60 ? 'warning' : 'success'}
              >
                {d.expired
                  ? t('expired', { date: day(d.validUntil) })
                  : t('validUntil', { date: day(d.validUntil) })}
              </Badge>
            ) : (
              <Badge>{t('noExpiry')}</Badge>
            )}
          </div>
          {d.fileIds.length > 0 && (
            <div className="flex gap-2">
              {d.fileIds.map((f, i) => (
                <MediaLink
                  key={f}
                  items={d.fileIds.map((x, k) => ({ url: fileUrl.document(d.id, x), label: t('photo', { n: k + 1 }), kind: 'file' as const }))}
                  index={i}
                  className="text-sm text-brand hover:underline"
                >
                  {t('photo', { n: i + 1 })}
                </MediaLink>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Belge ekle (staff.manage). Sağlık muayenesinde yalnızca tarih tutulur (belge no ve fotoğraf alınmaz). */
export function DocumentDialog({
  userId,
  open,
  onOpenChange,
  onDone,
}: {
  userId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations('hr.document');
  const tt = useTranslations('staff.documentType');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<string>('MYK');
  const [title, setTitle] = useState('');
  const [docNo, setDocNo] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const health = type === 'HEALTH_CHECK';
  const submit = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append(
        'data',
        JSON.stringify({
          type,
          title,
          docNo: health ? '' : docNo,
          issuedOn: issuedOn || null,
          validUntil: validUntil || null,
        }),
      );
      if (!health)
        for (const [i, p] of photos.entries())
          form.append('photos', await (await fetch(p)).blob(), `belge-${i + 1}.jpg`);
      await api(`/staff/${userId}/documents`, { method: 'POST', form });
      toast.success(t('saved'));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<Plus />}
      title={t('add')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={submit}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('type')}>
          {(id) => (
            <Select id={id} value={type} onChange={(e) => setType(e.target.value)}>
              {STAFF_DOCUMENT_TYPES.map((k) => (
                <option key={k} value={k}>
                  {tt(k)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {health && <p className="text-[0.8125rem] text-muted">{t('healthHint')}</p>}
        <Field label={t('title')}>
          {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        {!health && (
          <Field label={t('docNo')}>
            {(id) => <Input id={id} value={docNo} onChange={(e) => setDocNo(e.target.value)} />}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('issuedOn')}>
            {(id) => (
              <Input id={id} type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
            )}
          </Field>
          <Field label={t('validUntilLabel')}>
            {(id) => (
              <Input id={id} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            )}
          </Field>
        </div>
        {!health && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <span key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p} alt={t('photo', { n: i + 1 })} className="size-20 rounded-lg object-cover" />
                  <button
                    type="button"
                    aria-label={t('removePhoto', { n: i + 1 })}
                    onClick={() => setPhotos(photos.filter((_, j) => j !== i))}
                    className="absolute end-1 top-1 flex size-6 items-center justify-center rounded-full bg-night/70 text-white"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <input
              ref={input}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setPhotos([...photos, await compressImage(f)].slice(0, 3));
                e.target.value = '';
              }}
            />
            <Button variant="secondary" disabled={photos.length >= 3} onClick={() => input.current?.click()}>
              <Camera className="size-4" aria-hidden />
              {t('addPhoto')}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

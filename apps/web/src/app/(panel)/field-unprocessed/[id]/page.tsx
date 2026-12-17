'use client';
import { FIELD_UNPROCESSED_TARGETS, type FieldUnprocessedTarget } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Camera, CloudOff, FileJson, Info, Link2, ListChecks } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, FactStrip, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { errorReason, extractId, targetHref, unprocessedCountKey, UNPROCESSED_TONE, type UnprocessedDetail } from '@/lib/field-unprocessed';
import { fullName, useDate } from '@/lib/format';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Gönderilen gövdeyi okunur biçimde gösterir: tarih, evet/hayır, kontrol listesi ve parça listeleri satır satır.
 * Alan adları bilinenlerde çevrilir, bilinmeyende olduğu gibi yazılır (teknik ayrıntı "Ham veri"de).
 */
function PayloadView({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const t = useTranslations('fieldUnprocessed.payload');
  const tc = useTranslations('common');
  const d = useDate();
  const label = (k: string) => (t.has(`key.${k}`) ? t(`key.${k}`) : k);
  const scalar = (v: unknown): ReactNode => {
    if (v === null || v === undefined || v === '') return <span className="text-muted">—</span>;
    if (typeof v === 'boolean') return v ? tc('yes') : tc('no');
    if (typeof v === 'string' && ISO_RE.test(v)) return d.dateTime(v);
    if (typeof v === 'number' || typeof v === 'string') return <span className="break-words whitespace-pre-wrap">{String(v)}</span>;
    return null;
  };
  if (!isRecord(value)) {
    if (Array.isArray(value)) return <ArrayView items={value} depth={depth} />;
    return <>{scalar(value)}</>;
  }
  const entries = Object.entries(value);
  if (!entries.length) return <span className="text-muted">—</span>;
  return (
    <dl className={depth ? 'grid gap-2 text-sm' : 'grid gap-3 text-sm sm:grid-cols-2'}>
      {entries.map(([k, v]) => {
        const wide = Array.isArray(v) || isRecord(v) || (typeof v === 'string' && v.length > 40);
        return (
          <div key={k} className={wide && !depth ? 'sm:col-span-2' : undefined}>
            <dt className="text-muted">{label(k)}</dt>
            <dd className="mt-0.5">{Array.isArray(v) ? <ArrayView items={v} depth={depth + 1} /> : isRecord(v) ? <div className="rounded-lg border border-line p-3"><PayloadView value={v} depth={depth + 1} /></div> : scalar(v)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function ArrayView({ items, depth }: { items: unknown[]; depth: number }) {
  if (!items.length) return <span className="text-muted">—</span>;
  return (
    <ul className="flex flex-col gap-2">
      {items.map((it, i) => (
        <li key={i} className={isRecord(it) ? 'rounded-lg border border-line p-3' : 'flex gap-2'}>
          {!isRecord(it) && <span className="text-muted tabular-nums">{i + 1}.</span>}
          <PayloadView value={it} depth={depth + 1} />
        </li>
      ))}
    </ul>
  );
}

/** "Kayda bağla": hedef türü + kaydın sayfa adresi (veya kimliği) + isteğe bağlı not. */
function LinkDialog({ r, open, onOpenChange, onDone }: { r: UnprocessedDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const t = useTranslations('fieldUnprocessed');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [type, setType] = useState<FieldUnprocessedTarget>(r.targetType ?? 'MAINTENANCE');
  const [target, setTarget] = useState(r.targetId ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = extractId(target);
  const submit = async () => {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/field/unprocessed/${r.id}/link`, { targetType: type, targetId: id, note: note.trim() });
      toast.success(t('linked'));
      onOpenChange(false);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<Link2 />}
      title={t('linkTitle')}
      description={t('linkText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!id} onClick={() => void submit()}>
            <Link2 className="size-4" aria-hidden />
            {t('link')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('targetType')}>
          {(fid) => (
            <Select id={fid} value={type} onChange={(e) => setType(e.target.value as FieldUnprocessedTarget)}>
              {FIELD_UNPROCESSED_TARGETS.map((k) => (
                <option key={k} value={k}>
                  {t(`target.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('targetRecord')} hint={t('targetRecordHint')} error={target && !id ? 'fieldUnprocessed.targetInvalid' : undefined}>
          {(fid, d) => <Input id={fid} aria-describedby={d} aria-invalid={!!target && !id} dir="ltr" className="text-start rtl:text-end" value={target} onChange={(e) => setTarget(e.target.value)} />}
        </Field>
        <Field label={t('note')} hint={tc('optional')}>
          {(fid, d) => <Textarea id={fid} aria-describedby={d} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <p className="text-[13px] text-muted">{t('linkRule')}</p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

export default function UnprocessedDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('fieldUnprocessed');
  const tr = useTranslations();
  const d = useDate();
  const qc = useQueryClient();
  const [linkOpen, setLinkOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const q = useQuery({ queryKey: ['field-unprocessed', id], queryFn: () => api<UnprocessedDetail>(`/field/unprocessed/${id}`), retry: false });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['field-unprocessed'] });
    void qc.invalidateQueries({ queryKey: unprocessedCountKey });
  };

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data)
    return <EmptyState icon={<CloudOff />} title={q.error instanceof ApiError && q.error.status === 404 ? t('notFound') : tr('common.loadFailed')} />;
  const r = q.data;
  const open = r.status === 'OPEN';
  const suggested = r.targetType && r.targetId ? targetHref(r.targetType, r.targetId) : null;
  const linked = r.linkedType && r.linkedId ? targetHref(r.linkedType, r.linkedId) : null;
  const file = (fid: string) => `/api/v1/field/unprocessed/${r.id}/files/${fid}`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/field-unprocessed">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon tone={open ? 'danger' : 'brand'}>
              <CloudOff />
            </HeaderIcon>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t(`action.${r.action}`)}</h1>
            <p className="mt-1 text-sm text-muted">{errorReason(r.errorCode, r.errorStatus, tr)}</p>
          </div>
          {open && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <Button className="h-12 text-base sm:h-10 sm:text-sm" onClick={() => setLinkOpen(true)}>
                <Link2 className="size-4" aria-hidden />
                {t('link')}
              </Button>
              <Button variant="secondary" className="h-12 text-base sm:h-10 sm:text-sm" onClick={() => setCloseOpen(true)}>
                <Ban className="size-4" aria-hidden />
                {t('close')}
              </Button>
            </div>
          )}
        </div>
      </div>

      <FactStrip
        items={[
          { label: t('strip.status'), value: <Badge tone={UNPROCESSED_TONE[r.status]}>{t(`status.${r.status}`)}</Badge> },
          { label: t('strip.sender'), value: r.user ? fullName(r.user) : '—' },
          { label: t('strip.occurredAt'), value: d.dateTime(r.occurredAt) },
          { label: t('strip.receivedAt'), value: d.dateTime(r.receivedAt) },
        ]}
      />

      {open && <Alert tone="warning">{t('openInfo')}</Alert>}
      {!open && (
        <Alert tone={r.status === 'LINKED' ? 'success' : 'brand'}>
          <span className="flex flex-col gap-1">
            <span>
              {r.status === 'LINKED' && r.linkedType ? (
                <>
                  {t('linkedTo', { target: t(`target.${r.linkedType}`) })}{' '}
                  {linked && (
                    <Link href={linked} className="font-medium underline">
                      {t('openRecord')}
                    </Link>
                  )}
                </>
              ) : (
                t('closedText')
              )}
            </span>
            <span className="text-[13px]">
              {t('resolvedBy', { name: r.resolvedBy ? fullName(r.resolvedBy) : '—', time: d.dateTime(r.resolvedAt) })}
              {r.resolutionNote ? ` · ${r.resolutionNote}` : ''}
            </span>
          </span>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader icon={<ListChecks />} title={t('formTitle')} description={t('formText')} />
          <div className="p-5">
            <PayloadView value={r.payload} />
          </div>
          <details className="border-t border-line px-5 py-3 text-sm">
            <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-medium text-muted">
              <FileJson className="size-4" aria-hidden />
              {t('raw')}
            </summary>
            <pre dir="ltr" className="mt-2 max-h-80 overflow-auto rounded-lg bg-canvas p-3 text-xs">
              {JSON.stringify(r.payload, null, 2)}
            </pre>
          </details>
        </Card>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader icon={<Info />} title={t('infoTitle')} />
            <dl className="grid gap-3 p-5 text-sm">
              <div>
                <dt className="text-muted">{t('suggestedTarget')}</dt>
                <dd className="mt-0.5">
                  {r.targetType ? (
                    <>
                      {t(`target.${r.targetType}`)}{' '}
                      {suggested && (
                        <Link href={suggested} className="font-medium text-brand hover:underline">
                          {t('openRecord')}
                        </Link>
                      )}
                    </>
                  ) : (
                    <span className="text-muted">{t('noTarget')}</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('request')}</dt>
                <dd dir="ltr" className="mt-0.5 text-start font-mono text-xs break-all rtl:text-end">
                  {r.method} {r.path}
                </dd>
              </div>
            </dl>
          </Card>
          <Card>
            <CardHeader icon={<Camera />} title={t('photos')} />
            {r.files.length === 0 ? (
              <p className="px-5 py-4 text-sm text-muted">{t('noPhotos')}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 p-5">
                {r.files.map((f, i) => (
                  <a key={f.id} href={file(f.id)} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={file(f.id)} alt={t('photo', { n: i + 1 })} className="aspect-square w-full rounded-lg border border-line object-cover" />
                  </a>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {open && <LinkDialog key={String(linkOpen)} r={r} open={linkOpen} onOpenChange={setLinkOpen} onDone={refresh} />}
      <SimpleDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title={t('closeTitle')}
        description={t('closeText')}
        label={t('closeReason')}
        kind="reason"
        confirmLabel={t('close')}
        danger
        onSubmit={async (note) => {
          await post(`/field/unprocessed/${r.id}/close`, { note });
          toast.success(t('closed'));
          refresh();
        }}
      />
    </div>
  );
}

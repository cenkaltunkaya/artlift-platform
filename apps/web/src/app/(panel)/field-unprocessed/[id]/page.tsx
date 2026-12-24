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
import { errorReason, extractId, targetHref, unprocessedCountKey, type UnprocessedDetail, type UnprocessedRelated } from '@/lib/field-unprocessed';
import { fullName, useDate } from '@/lib/format';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';
import { UNPROCESSED_STATUS_TONE } from '@/lib/status-tones';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Gövdedeki kayıt kimliği alanları: ham kimlik yerine (varsa) kayıt numarası bağlantısı gösterilir. */
const UUID_VALUE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Yalnız teknik olan alanlar (ham veride kalır). */
const HIDDEN_KEYS = new Set(['clientId', 'deviceId', 'idempotencyKey']);

type PayloadCtx = { action: string; related?: UnprocessedRelated };

/**
 * Gönderilen gövdeyi okunur biçimde gösterir: tarih, evet/hayır, kontrol listesi ve parça listeleri satır satır.
 * Alan adları bilinenlerde çevrilir; kayıt kimlikleri (faultId...) kayıt numarasıyla gösterilir, eşleşmeyen kimlik ve
 * teknik alanlar gizlenir (kullanıcı denemesi, ofis-elif / yetkili-selim). Teknik ayrıntı "Ham veri"de.
 */
function PayloadView({ value, depth = 0, ctx }: { value: unknown; depth?: number; ctx: PayloadCtx }) {
  const t = useTranslations('fieldUnprocessed.payload');
  const tu = useTranslations('fieldUnprocessed');
  const tc = useTranslations('common');
  const d = useDate();
  // "method" tahsilatta ödeme şekli, bakım/arıza/iş emrinde başlatma yöntemidir (QR / kod).
  const label = (k: string) => {
    if (k === 'method' && ctx.action !== 'PAYMENT_FIELD') return t('key.siteMethod');
    return t.has(`key.${k}`) ? t(`key.${k}`) : k;
  };
  const relatedLink = (k: string, v: string): ReactNode | undefined => {
    const r = ctx.related;
    if (k === 'faultId' && r?.fault?.id === v) return <Link href={`/faults/${v}`} className="font-medium text-brand hover:underline">{tu('related.fault')} {r.fault.number}</Link>;
    if (k === 'maintenanceId' && r?.maintenance?.id === v)
      return <Link href={`/maintenance/${v}`} className="font-medium text-brand hover:underline">{r.maintenance.number ?? tu('related.maintenancePeriod', { period: r.maintenance.period })}</Link>;
    if (k === 'workOrderId' && r?.workOrder?.id === v) return <Link href={`/work-orders/${v}`} className="font-medium text-brand hover:underline">{r.workOrder.number}</Link>;
    if (k === 'elevatorId' && r?.elevator?.id === v) return <Link href={`/elevators/${v}`} className="font-medium text-brand hover:underline">{r.elevator.code}</Link>;
    return undefined;
  };
  const scalar = (v: unknown, k?: string): ReactNode => {
    if (v === null || v === undefined || v === '') return <span className="text-muted">—</span>;
    if (typeof v === 'boolean') return v ? tc('yes') : tc('no');
    if (typeof v === 'string' && ISO_RE.test(v)) return d.dateTime(v);
    if (k === 'method' && typeof v === 'string' && t.has(`value.${v}`)) return t(`value.${v}`);
    if (typeof v === 'number' || typeof v === 'string') return <span className="break-words whitespace-pre-wrap">{String(v)}</span>;
    return null;
  };
  if (!isRecord(value)) {
    if (Array.isArray(value)) return <ArrayView items={value} depth={depth} ctx={ctx} />;
    return <>{scalar(value)}</>;
  }
  const entries = Object.entries(value).flatMap(([k, v]): [string, unknown, ReactNode?][] => {
    if (HIDDEN_KEYS.has(k)) return [];
    if (typeof v === 'string' && UUID_VALUE.test(v)) {
      const link = relatedLink(k, v);
      return link ? [[k, v, link]] : [];
    }
    return [[k, v]];
  });
  if (!entries.length) return <span className="text-muted">—</span>;
  return (
    <dl className={depth ? 'grid gap-2 text-sm' : 'grid gap-3 text-sm sm:grid-cols-2'}>
      {entries.map(([k, v, link]) => {
        const wide = Array.isArray(v) || isRecord(v) || (typeof v === 'string' && v.length > 40 && !link);
        return (
          <div key={k} className={wide && !depth ? 'sm:col-span-2' : undefined}>
            <dt className="text-muted">{link ? relatedLabel(k, tu, label) : label(k)}</dt>
            <dd className="mt-0.5">
              {link ?? (Array.isArray(v) ? <ArrayView items={v} depth={depth + 1} ctx={ctx} /> : isRecord(v) ? <div className="rounded-lg border border-line p-3"><PayloadView value={v} depth={depth + 1} ctx={ctx} /></div> : scalar(v, k))}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function relatedLabel(k: string, tu: (key: string) => string, fallback: (k: string) => string) {
  switch (k) {
    case 'faultId':
      return tu('related.fault');
    case 'maintenanceId':
      return tu('related.maintenance');
    case 'workOrderId':
      return tu('related.workOrder');
    case 'elevatorId':
      return tu('related.elevator');
    default:
      return fallback(k);
  }
}

function ArrayView({ items, depth, ctx }: { items: unknown[]; depth: number; ctx: PayloadCtx }) {
  if (!items.length) return <span className="text-muted">—</span>;
  return (
    <ul className="flex flex-col gap-2">
      {items.map((it, i) => (
        <li key={i} className={isRecord(it) ? 'rounded-lg border border-line p-3' : 'flex gap-2'}>
          {!isRecord(it) && <span className="text-muted tabular-nums">{i + 1}.</span>}
          <PayloadView value={it} depth={depth + 1} ctx={ctx} />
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
  // Sunucunun bulduğu kayıt (arıza/bakım/iş emri) önceden seçili gelir; ofis adres kopyalamak zorunda kalmaz.
  const guess: [FieldUnprocessedTarget, string] | null = r.targetType && r.targetId
    ? [r.targetType, r.targetId]
    : r.related?.fault
      ? ['FAULT', r.related.fault.id]
      : r.related?.maintenance
        ? ['MAINTENANCE', r.related.maintenance.id]
        : r.related?.workOrder
          ? ['WORK_ORDER', r.related.workOrder.id]
          : null;
  const [type, setType] = useState<FieldUnprocessedTarget>(guess?.[0] ?? 'MAINTENANCE');
  const [target, setTarget] = useState(guess?.[1] ?? '');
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
          {(fid, d) => <Input id={fid} aria-describedby={d} aria-invalid={!!target && !id} dir="ltr" className="text-start" value={target} onChange={(e) => setTarget(e.target.value)} />}
        </Field>
        <Field label={t('note')} hint={tc('optional')}>
          {(fid, d) => <Textarea id={fid} aria-describedby={d} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <p className="text-[0.8125rem] text-muted">{t('linkRule')}</p>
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
            <h1 className="title-record">{t(`action.${r.action}`)}</h1>
            <p className="mt-1 text-sm text-muted">{errorReason(r.errorCode, r.errorStatus, tr, r.errorParams)}</p>
          </div>
          {open && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <Button size="touch" className="text-base sm:text-sm" onClick={() => setLinkOpen(true)}>
                <Link2 className="size-4" aria-hidden />
                {t('link')}
              </Button>
              <Button variant="secondary" size="touch" className="text-base sm:text-sm" onClick={() => setCloseOpen(true)}>
                <Ban className="size-4" aria-hidden />
                {t('close')}
              </Button>
            </div>
          )}
        </div>
      </div>

      <FactStrip
        items={[
          { label: t('strip.status'), value: <Badge tone={UNPROCESSED_STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge> },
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
            <span className="text-[0.8125rem]">
              {/* Ar-Ge tur 6 kalanları: kural reddi kendiliğinden kapanır (teknisyene gösterildi; ofisin işi yok). */}
              {r.resolutionNote === 'RULE_REJECTION'
                ? t('ruleRejection', { time: d.dateTime(r.resolvedAt) })
                : t('resolvedBy', { name: r.resolvedBy ? fullName(r.resolvedBy) : '—', time: d.dateTime(r.resolvedAt) })}
              {r.resolutionNote && r.resolutionNote !== 'RULE_REJECTION' ? ` · ${r.resolutionNote}` : ''}
            </span>
          </span>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader icon={<ListChecks />} title={t('formTitle')} description={t('formText')} />
          <div className="p-5">
            <PayloadView value={r.payload} ctx={{ action: r.action, related: r.related }} />
          </div>
          <details className="border-t border-line px-5 py-3 text-sm">
            <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-medium text-muted">
              <FileJson className="size-4" aria-hidden />
              {t('raw')}
            </summary>
            <p className="mt-2 text-xs text-muted">
              {t('request')}:{' '}
              <span dir="ltr" className="font-mono break-all">
                {r.method} {r.path}
              </span>
            </p>
            <pre dir="ltr" className="mt-2 max-h-80 overflow-auto rounded-lg bg-canvas p-3 text-xs">
              {JSON.stringify(r.payload, null, 2)}
            </pre>
          </details>
        </Card>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader icon={<Info />} title={t('infoTitle')} />
            <dl className="grid gap-3 p-5 text-sm">
              {(r.targetType || !(r.related?.fault || r.related?.maintenance || r.related?.workOrder)) && (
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
              )}
              {r.related?.elevator && (
                <div>
                  <dt className="text-muted">{t('related.elevator')}</dt>
                  <dd className="mt-0.5">
                    <Link href={`/elevators/${r.related.elevator.id}`} className="font-medium text-brand hover:underline">
                      <span className="font-mono">{r.related.elevator.code}</span> · {r.related.elevator.name}
                    </Link>
                    <span className="block text-[0.8125rem] text-muted">{r.related.elevator.building}</span>
                  </dd>
                </div>
              )}
              {r.related?.fault && (
                <div>
                  <dt className="text-muted">{t('related.fault')}</dt>
                  <dd className="mt-0.5">
                    <Link href={`/faults/${r.related.fault.id}`} className="font-mono font-medium text-brand hover:underline">
                      {r.related.fault.number}
                    </Link>
                  </dd>
                </div>
              )}
              {r.related?.maintenance && (
                <div>
                  <dt className="text-muted">{t('related.maintenance')}</dt>
                  <dd className="mt-0.5">
                    <Link href={`/maintenance/${r.related.maintenance.id}`} className="font-medium text-brand hover:underline">
                      {r.related.maintenance.number ?? t('related.maintenancePeriod', { period: r.related.maintenance.period })}
                    </Link>
                  </dd>
                </div>
              )}
              {r.related?.workOrder && (
                <div>
                  <dt className="text-muted">{t('related.workOrder')}</dt>
                  <dd className="mt-0.5">
                    <Link href={`/work-orders/${r.related.workOrder.id}`} className="font-mono font-medium text-brand hover:underline">
                      {r.related.workOrder.number}
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
          </Card>
          <Card>
            <CardHeader icon={<Camera />} title={t('photos')} />
            {r.files.length === 0 ? (
              <p className="px-5 py-4 text-sm text-muted">{t('noPhotos')}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 p-5">
                {r.files.map((f, i) => (
                  <MediaLink key={f.id} items={r.files.map((x, k) => ({ url: file(x.id), label: t('photo', { n: k + 1 }) }))} index={i}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img loading="lazy" decoding="async" src={thumbUrl(file(f.id))} alt={t('photo', { n: i + 1 })} className="aspect-square w-full rounded-lg border border-line object-cover" />
                  </MediaLink>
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

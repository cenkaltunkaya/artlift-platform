'use client';
import { FaultQuotesCard, PartsSteps, requestSteps } from '@/components/faults/parts-progress';
import type { Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Building2, Car, ChevronRight, ClipboardCheck, Eye, PackageSearch, FilePlus2, History, Info, MapPin, PenLine, Phone, Siren, TriangleAlert, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AssignPicker } from '@/components/faults/assign-picker';
import { OfficeResolveButton } from '@/components/faults/office-resolve';
import { FaultInternalNote } from '@/components/faults/internal-note';
import { FaultMessagesCard } from '@/components/faults/fault-messages';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { FaultFlags, FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { BackLink } from '@/components/registry/back-link';
import { mapsUrl } from '@/components/registry/location-picker';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { Button, buttonClass, DangerActions } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm';
import { Field, Textarea } from '@/components/ui/field';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { Alert, Badge, Card, CardHeader, EmptyState, FactStrip, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { OPEN_REQUEST, PART_REQUEST_TONE } from '@/lib/part-requests';
import { LoadError } from '@/components/ui/load-error';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { durationText, type FaultDetail } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { useCan } from '@/lib/session';
import { FieldPartsList } from '@/components/stock/parts-list';
import { PdfButton } from '@/components/pdf-actions';

function Step({ label, time, extra }: { label: string; time: string | null; extra?: string | null }) {
  const d = useDate();
  return (
    <li className="relative flex gap-3 pb-4 ps-5 last:pb-0">
      <span className={`absolute start-0 top-1.5 size-2.5 rounded-full ${time ? 'bg-brand' : 'bg-line'}`} aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-[13px] text-muted">
          {time ? d.dateTime(time) : '—'}
          {extra ? ` · ${extra}` : ''}
        </span>
      </span>
    </li>
  );
}

export default function FaultDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('faults');
  const tdur = useTranslations('faults.duration');
  const tw = useTranslations('staff.warning');
  const tpr = useTranslations('partRequests');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelKind, setCancelKind] = useState<'working' | 'falseAlarm' | null>(null);
  const [busy, setBusy] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [prioBusy, setPrioBusy] = useState(false);
  const router = useRouter();
  const q = useQuery({
    queryKey: ['faults', id],
    queryFn: () => api<FaultDetail>(`/faults/${id}`),
    refetchInterval: 30_000,
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  // Yalnız gerçek "bulunamadı" (404) bu metni alır; sunucu hatasında açık hata kutusu + Tekrar dene (saha 19.12).
  if (!q.data && q.isError && !(q.error instanceof ApiError && q.error.status === 404))
    return (
      <Card>
        <LoadError detail error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
      </Card>
    );
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/faults" className="text-brand hover:underline">{t('title')}</Link>} />;
  const f = q.data as typeof q.data & DeletedFields;
  const deleted = Boolean(f.deletedAt);
  const b = f.elevator.building;
  const open = f.status === 'OPEN' || f.status === 'ASSIGNED';
  const trappedOpen = f.trapped && open;
  // "Teknisyeni ara": atanmış teknisyenin telefonu varsa (arıza kapanana kadar).
  const callable = !!f.assignee?.phone && (open || f.status === 'IN_PROGRESS');
  const time = (v: string | null | undefined) => (v ? d.time(v) : '');
  const dur = (a: string | null, z: string | null) => durationText(a, z, (k, v) => tdur(k, v));
  const file = (fid: string) => `/api/v1/faults/${f.id}/files/${fid}`;
  const items = ((f.checklist ?? []) as Checklist).flatMap((g) => g.items).filter((i) => f.faultyItems.includes(i.id));

  const assign = async (userId: string) => {
    try {
      const r = await post<{ warnings?: string[] }>(`/faults/${id}/assign`, { userId });
      if (r?.warnings?.includes('ASSIGNEE_ON_LEAVE')) toast.warning(tw('ASSIGNEE_ON_LEAVE'));
      else toast.success(t('assigned'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  // 34. tur: öncelik Normal ↔ Acil (mahsur ayrı; buradan değişmez).
  const togglePriority = async (urgent: boolean) => {
    setPrioBusy(true);
    try {
      await post(`/faults/${id}/priority`, { urgent });
      toast.success(t(urgent ? 'priority.madeUrgent' : 'priority.madeNormal'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPrioBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      // Cenk 19.12: hazır seçenek (Asansör çalıştı / Hatalı ihbar) + isteğe bağlı açıklama tek gerekçe olarak yazılır.
      const note = reason.trim();
      const kind = cancelKind ? t(`cancelKind.${cancelKind}`) : '';
      await post(`/faults/${id}/cancel`, { reason: kind && note ? `${kind}: ${note}` : kind || note });
      setCancelOpen(false);
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // Arızadan parça teklifi: asansör, cari ve arızadaki parçalar dolu taslak açılır.
  const partsQuote = async () => {
    setQuoting(true);
    try {
      const r = await post<{ id: string }>(`/quotes/from-fault/${id}`, { type: 'PARTS' });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      router.push(`/quotes/${r.id}`);
    } catch (e) {
      toast.error(errorText(e));
      setQuoting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/faults">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon tone={f.trapped && open ? 'danger' : 'brand'}>
              <Siren />
            </HeaderIcon>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{elevatorLabel(f.elevator)}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <span className="font-mono">{f.number}</span>·
              <Link href={`/elevators/${f.elevator.id}`} className="font-mono text-brand hover:underline">
                {f.elevator.code}
              </Link>
              ·
              <Link href={`/buildings/${b.id}`} className="inline-flex items-center gap-1 text-brand hover:underline">
                <Building2 className="size-3.5" aria-hidden />
                {b.customer.name === b.name ? b.name : `${b.name} · ${b.customer.name}`}
              </Link>
            </p>
          </div>
          {!deleted && <div className="flex flex-wrap items-center gap-2">
            {/* 19.12.2026: mahsur arızada ilk iş teknisyene ulaşmak; "Arızayı gider" ikincil yere iner. */}
            {!trappedOpen && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && can('fault.manage') && (
              <OfficeResolveButton key={f.version} faultId={f.id} assignee={f.assignee} />
            )}
            {open && can('fault.assign') && (
              <AssignPicker
                current={f.assignee}
                primary={!f.assignee || (trappedOpen && !callable)}
                faultTechnicianId={f.elevator.faultTechnicianId}
                maintenanceTechnicianId={f.elevator.maintenanceTechnicianId}
                onPick={assign}
              />
            )}
            {callable && (
              <a
                href={`tel:${f.assignee!.phone}`}
                className={buttonClass({ variant: trappedOpen ? 'primary' : 'secondary', size: 'sm' })}
              >
                <Phone className="size-4" aria-hidden />
                {t('callTechnician')}
              </a>
            )}
            {f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && !f.trapped && can('fault.assign') && (
              <Button variant="secondary" loading={prioBusy} onClick={() => togglePriority(!f.urgent)}>
                <Zap className={f.urgent ? 'size-4' : 'size-4 text-warning'} aria-hidden />
                {t(f.urgent ? 'priority.makeNormal' : 'priority.makeUrgent')}
              </Button>
            )}
            {can('quote.create') && f.status !== 'CANCELLED' && !(f.partRequests ?? []).some((r) => OPEN_REQUEST.includes(r.status)) && (
              <Button variant="secondary" loading={quoting} onClick={partsQuote}>
                <FilePlus2 className="size-4" aria-hidden />
                {t('partsQuote')}
              </Button>
            )}
            {trappedOpen && can('fault.manage') && <OfficeResolveButton key={f.version} faultId={f.id} assignee={f.assignee} secondary />}
            {f.status === 'RESOLVED' && (
              <PdfButton variant="primary" url={`/api/v1/faults/${f.id}/pdf`} filename={`${f.number}-servis-formu.pdf`} label={t('pdf')} />
            )}
            <DangerActions>
              {f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && can('fault.manage') && (
                <Button variant="dangerOutline" onClick={() => setCancelOpen(true)}>
                  <Ban className="size-4" aria-hidden />
                  {t('cancel')}
                </Button>
              )}
              {f.status !== 'RESOLVED' && can('fault.manage') && <DeleteButton path={`/faults/${f.id}`} listHref="/faults" />}
            </DangerActions>
          </div>}
        </div>
      </div>
      <DeletedBanner record={f} path={`/faults/${f.id}`} canRestore={can('fault.manage')} />

      <FactStrip
        items={[
          {
            label: t('strip.status'),
            value: (
              <>
                <FaultStatusBadge status={f.status} />
                <FaultFlags f={f} />
              </>
            ),
          },
          { label: t('strip.technician'), value: f.assignee ? fullName(f.assignee) : <span className="text-muted">{t('strip.pool')}</span> },
          { label: t('strip.elevator'), value: <RunStateBadge state={f.elevator.runState} /> },
          {
            label: f.resolvedAt ? t('strip.total') : f.status === 'CANCELLED' ? t('strip.opened') : t('strip.waiting'),
            value: f.status === 'CANCELLED' ? d.dateTime(f.createdAt) : dur(f.createdAt, f.resolvedAt ?? new Date().toISOString()),
          },
        ]}
      />

      {f.trapped && open && (
        <Alert>
          <span className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4" aria-hidden />
            {t('trappedAlert', { count: f.alertCount })}
          </span>
        </Alert>
      )}
      {f.status === 'ASSIGNED' && f.assignee && (
        <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${f.trapped && !f.seenAt ? 'font-medium text-danger' : 'text-muted'}`} role="status">
          {f.seenAt ? (
            <span className="inline-flex items-center gap-1.5">
              <Eye className="size-4" aria-hidden />
              {t('seen.seenAt', { time: time(f.seenAt) })}
              {f.departedAt && (
                <>
                  {' · '}
                  <Car className="size-4" aria-hidden />
                  {t('seen.departedAt', { time: time(f.departedAt) })}
                </>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <Eye className="size-4" aria-hidden />
              {t('seen.notYet', { minutes: Math.max(0, Math.round((Date.now() - new Date(f.assignedAt ?? f.createdAt).getTime()) / 60_000)) })}
            </span>
          )}
        </p>
      )}

      {/* Telefonda bölümler tek açık akordeon (Cenk 22.12: "sayfa çok uzuyor"); geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly defaultOpen="info">
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <AccordionItem id="info">
        <Card>
          <CardHeader icon={<Info />} title={t('info')} summary={f.description || undefined} />
          <div className="flex flex-col gap-3 p-5 text-sm">
            <p className="text-base break-words whitespace-pre-wrap">{f.description || '—'}</p>
            <FaultInternalNote key={f.version} faultId={f.id} note={f.internalNote ?? ''} canEdit={can('fault.assign')} />
            <p className="text-muted">
              {t('reporter')}: {f.reporterName || '—'}
              {f.reporterPhone && (
                <a href={`tel:${f.reporterPhone}`} className="ms-2 inline-flex items-center gap-1 text-brand" dir="ltr">
                  <Phone className="size-3.5" aria-hidden />
                  {formatPhone(f.reporterPhone)}
                </a>
              )}
            </p>
            <p className="text-muted">
              {t('openedBy', { name: fullName(f.openedBy) })} · {t(`source.${f.source}`)}
            </p>
            {b.managerPhone && (
              <p className="text-muted">
                {t('manager')}: {b.managerName ?? ''}{' '}
                <a href={`tel:${b.managerPhone}`} className="text-brand" dir="ltr">
                  {formatPhone(b.managerPhone)}
                </a>
              </p>
            )}
            {f.cancelReason && <Alert tone="warning">{t('cancelled', { reason: f.cancelReason === 'FIELD_UNDO' ? t('fieldUndo') : f.cancelReason })}</Alert>}
          </div>
        </Card>
        </AccordionItem>
        <AccordionItem id="timeline">
        <Card>
          <CardHeader icon={<History />} title={t('timeline')} summary={t(`status.${f.status}`)} />
          <ol className="p-5">
            <Step label={t('step.opened')} time={f.createdAt} />
            <Step
              label={f.assignee ? t(`step.assigned.${f.assignMethod ?? 'ASSIGN'}`, { name: fullName(f.assignee) }) : t('step.pool')}
              time={f.assignedAt}
              extra={dur(f.createdAt, f.assignedAt)}
            />
            {(f.seenAt || f.departedAt) && <Step label={t('step.seen')} time={f.seenAt ?? null} extra={dur(f.assignedAt, f.seenAt ?? null)} />}
            {f.departedAt && <Step label={t('step.departed')} time={f.departedAt} extra={dur(f.seenAt ?? f.assignedAt, f.departedAt)} />}
            <Step label={t('step.arrived')} time={f.arrivedAt} extra={dur(f.assignedAt ?? f.createdAt, f.arrivedAt)} />
            <Step label={t('step.resolved')} time={f.resolvedAt} extra={f.resolvedAt ? t('total', { d: dur(f.createdAt, f.resolvedAt) ?? '' }) : null} />
          </ol>
          {f.locationStatus && (
            <p className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-[13px] text-muted">
              {t(`location.${f.locationStatus}`, { distance: f.distanceM ?? 0 })}
              {f.latitude !== null && f.longitude !== null && (
                <a href={mapsUrl(f.latitude, f.longitude)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand">
                  <MapPin className="size-3.5" aria-hidden />
                  {t('onMap')}
                </a>
              )}
            </p>
          )}
        </Card>
        </AccordionItem>
      </div>

      {(f.partRequests ?? []).length > 0 && (
        <AccordionItem id="parts">
        <Card>
          <CardHeader icon={<PackageSearch />} title={tpr('office.faultCard')} summary={tpr('office.count', { count: (f.partRequests ?? []).length })} />
          <ul className="divide-y divide-line">
            {(f.partRequests ?? []).map((r) => {
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={PART_REQUEST_TONE[r.status]}>{tpr(`status.${r.status}`)}</Badge>
                      <span className="text-[13px] text-muted">
                        {fullName(r.requestedBy)} · {d.dateTime(r.requestedAt)}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-sm">{r.lines.map((l) => `${l.name} × ${l.quantity}`).join(', ')}</span>
                    {(() => {
                      const steps = requestSteps(r.status);
                      return steps && <span className="mt-2 block"><PartsSteps steps={steps} /></span>;
                    })()}
                  </span>
                  {can('quote.create') && <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />}
                </>
              );
              return (
                <li key={r.id}>
                  {can('quote.create') ? (
                    <Link href={`/part-requests/${r.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
                      {body}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 px-5 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
        </AccordionItem>
      )}

      <AccordionItem id="quotes">
        <FaultQuotesCard f={f} linkQuotes={can('quote.read')} />
      </AccordionItem>

      {/* Arızanın mesajları ve ofisten müşteriye SMS (20.12.2026) */}
      <AccordionItem id="messages">
        <FaultMessagesCard f={f} />
      </AccordionItem>

      {f.status === 'RESOLVED' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <AccordionItem id="result">
          <Card>
            <CardHeader
              icon={<ClipboardCheck />}
              title={t('result')}
              summary={items.length ? <span className="font-medium text-danger">{t('faultyCount', { count: items.length })}</span> : t('noFaultyItems')}
            />
            <div className="flex flex-col gap-3 p-5 text-sm">
              <p className="flex flex-wrap gap-2">
                {f.runState && <RunStateBadge state={f.runState} />}
                {f.cause && <span className="rounded-md bg-canvas px-2 py-0.5">{t(`cause.${f.cause}`)}</span>}
              </p>
              {f.officeClosedBy && <p className="text-muted">{t('officeResolve.closedBy', { name: fullName(f.officeClosedBy) })}</p>}
              <div>
                <p className="font-medium">{t('faultyItems')}</p>
                {items.length ? (
                  <ul className="list-inside list-disc text-danger">
                    {items.map((i) => (
                      <li key={i.id}>{i.title}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted">{t('noFaultyItems')}</p>
                )}
              </div>
              {f.parts.length > 0 && (
                <FieldPartsList parts={f.parts} linkable={can('stock.read')} />
              )}
              {f.note && <p className="whitespace-pre-wrap">{f.note}</p>}
              {f.photoFileIds.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {f.photoFileIds.map((fid, i) => (
                    <a key={fid} href={file(fid)} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={file(fid)} alt={t('photo', { n: i + 1 })} className="aspect-square w-full rounded-lg border border-line object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </Card>
          </AccordionItem>
          <AccordionItem id="signature">
          <Card>
            <CardHeader icon={<PenLine />} title={t('signature')} summary={f.signatureFileId ? f.signerName : t('unsigned')} />
            <div className="flex flex-col gap-3 p-5 text-sm">
              <p>{f.managerInformed ? t('managerInformed') : t('managerNotInformed')}</p>
              {f.signatureFileId ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={file(f.signatureFileId)} alt={t('signature')} className="h-32 w-full rounded-lg border border-line bg-white object-contain" />
                  <p className="font-medium">{f.signerName}</p>
                </>
              ) : (
                <Alert tone="warning">{f.managerSmsAt ? t('unsignedSms', { time: d.dateTime(f.managerSmsAt) }) : t('unsignedNoSms')}</Alert>
              )}
            </div>
          </Card>
          </AccordionItem>
        </div>
      )}
      </AccordionGroup>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t('cancelTitle')}
        description={t('cancelText')}
        confirmLabel={t('cancel')}
        danger
        busy={busy}
        confirmDisabled={!cancelKind && reason.trim().length < 3}
        onConfirm={cancel}
      >
        <div className="flex flex-col gap-4">
          <div role="group" aria-label={t('cancelKind.label')} className="grid grid-cols-2 gap-2">
            {(['working', 'falseAlarm'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={cancelKind === k}
                onClick={() => setCancelKind(cancelKind === k ? null : k)}
                className={`min-h-12 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${cancelKind === k ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink hover:border-muted/50'}`}
              >
                {t(`cancelKind.${k}`)}
              </button>
            ))}
          </div>
          <Field label={cancelKind ? t('cancelNote') : t('cancelReason')}>{(fid) => <Textarea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </div>
      </ConfirmDialog>
    </div>
  );
}

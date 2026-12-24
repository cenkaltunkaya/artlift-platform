'use client';
import { FaultQuotesCard, PartsSteps, requestSteps } from '@/components/faults/parts-progress';
import type { Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Building2, CalendarClock, CalendarX2, Car, ChevronRight, ClipboardCheck, Eye, PackageSearch, FilePlus2, History, Info, MapPin, MoreHorizontal, PenLine, Phone, ShieldCheck, Siren, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AssignPicker } from '@/components/faults/assign-picker';
import { OfficeResolveButton } from '@/components/faults/office-resolve';
import { FaultInternalNote } from '@/components/faults/internal-note';
import { FaultMessagesCard } from '@/components/faults/fault-messages';
import { useRouter } from 'next/navigation';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { FaultFlags, FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { FaultTargetBadge } from '@/components/faults/target-badge';
import { PostponeDialog, todayIstanbul, usePostponeDate, useUnpostpone } from '@/components/faults/postpone-dialog';
import { activePostponement, canPostponeFault } from '@artlift/shared';
import { BackLink } from '@/components/registry/back-link';
import { mapsUrl } from '@/components/registry/location-picker';
import { DeleteButton, DeleteDialog, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { RecordTasksCard } from '@/components/tasks/record-tasks-card';
import { Button, buttonClass, DangerActions } from '@/components/ui/button';
import { FaultCancelDialog } from '@/components/faults/cancel-dialog';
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
import { FaultSurveyCard } from '@/components/faults/survey-card';
import { MediaLink } from '@/components/ui/media-viewer';
import { canMarkRescued, RescueButton, RescuedNote } from '@/components/faults/rescue';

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
  const [deleteOpen, setDeleteOpen] = useState(false);
  const tc = useTranslations('common');
  const td = useTranslations('deleted');
  const [quoting, setQuoting] = useState(false);
  const [prioBusy, setPrioBusy] = useState(false);
  const [postponeOpen, setPostponeOpen] = useState(false);
  const tp = useTranslations('faults.postpone');
  const pfmt = usePostponeDate();
  const unpostpone = useUnpostpone();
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
  // 23.12.2026: ertelenmiş arıza (ertelenen gün bugün ya da sonra).
  const postponed = activePostponement(f, todayIstanbul());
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

  const liveFault = f.status !== 'RESOLVED' && f.status !== 'CANCELLED';
  const moreItems: { key: string; label: string; icon: ReactNode; onSelect: () => void; danger?: boolean }[] = deleted
    ? []
    : [
        ...(liveFault && !f.trapped && can('fault.assign') ? [{ key: 'prio', label: t(f.urgent ? 'priority.makeNormal' : 'priority.makeUrgent'), icon: <Zap />, onSelect: () => void togglePriority(!f.urgent) }] : []),
        ...(canPostponeFault(f) && can('fault.assign') ? [{ key: 'postpone', label: postponed ? tp('change') : tp('button'), icon: <CalendarClock />, onSelect: () => setPostponeOpen(true) }] : []),
        ...(postponed && can('fault.assign') ? [{ key: 'unpostpone', label: tp('remove'), icon: <CalendarX2 />, onSelect: () => void unpostpone(f.id) }] : []),
        ...(can('quote.create') && f.status !== 'CANCELLED' && !(f.partRequests ?? []).some((r) => OPEN_REQUEST.includes(r.status))
          ? [{ key: 'quote', label: t('partsQuote'), icon: <FilePlus2 />, onSelect: () => void partsQuote() }]
          : []),
        ...(liveFault && can('fault.manage') ? [{ key: 'cancel', label: t('cancel'), icon: <Ban />, onSelect: () => setCancelOpen(true), danger: true }] : []),
        ...(f.status !== 'RESOLVED' && can('fault.manage') ? [{ key: 'delete', label: td('delete'), icon: <Trash2 />, onSelect: () => setDeleteOpen(true), danger: true }] : []),
      ];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/faults">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon tone={f.trapped && open ? 'danger' : 'brand'}>
              <Siren />
            </HeaderIcon>
            <h1 className="title-record">{elevatorLabel(f.elevator)}</h1>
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
                className={buttonClass({ variant: trappedOpen ? 'primary' : 'secondary' })}
              >
                <Phone className="size-4" aria-hidden />
                {t('callTechnician')}
              </a>
            )}
            {/* Ar-Ge tur 6 kalanları: yolcuları itfaiye/bina görevlisi çıkardıysa ofis de işaretler. */}
            {canMarkRescued(f) && can('fault.assign') && <RescueButton faultId={f.id} />}
            {/* 24.12.2026 denetim (ekran-masaustu-saha-16): bilgisayarda yalnız ana işlemler düğme; diğerleri "Diğer işlemler"
                menüsünde, İptal ve Sil en altta. Telefonda düzen değişmedi. */}
            <span className="contents lg:hidden">
            {f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && !f.trapped && can('fault.assign') && (
              <Button variant="secondary" loading={prioBusy} onClick={() => togglePriority(!f.urgent)}>
                <Zap className={f.urgent ? 'size-4' : 'size-4 text-warning'} aria-hidden />
                {t(f.urgent ? 'priority.makeNormal' : 'priority.makeUrgent')}
              </Button>
            )}
            {canPostponeFault(f) && can('fault.assign') && (
              <Button variant="secondary" onClick={() => setPostponeOpen(true)}>
                <CalendarClock className="size-4" aria-hidden />
                {postponed ? tp('change') : tp('button')}
              </Button>
            )}
            {postponed && can('fault.assign') && (
              <Button variant="secondary" onClick={() => void unpostpone(f.id)}>
                <CalendarX2 className="size-4" aria-hidden />
                {tp('remove')}
              </Button>
            )}
            {can('quote.create') && f.status !== 'CANCELLED' && !(f.partRequests ?? []).some((r) => OPEN_REQUEST.includes(r.status)) && (
              <Button variant="secondary" loading={quoting} onClick={partsQuote}>
                <FilePlus2 className="size-4" aria-hidden />
                {t('partsQuote')}
              </Button>
            )}
            </span>
            {trappedOpen && can('fault.manage') && <OfficeResolveButton key={f.version} faultId={f.id} assignee={f.assignee} secondary />}
            {f.status === 'RESOLVED' && (
              <PdfButton variant="primary" url={`/api/v1/faults/${f.id}/pdf`} filename={`${f.number}-servis-formu.pdf`} label={t('pdf')} />
            )}
            <span className="contents lg:hidden">
            <DangerActions>
              {f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && can('fault.manage') && (
                <Button variant="dangerOutline" onClick={() => setCancelOpen(true)}>
                  <Ban className="size-4" aria-hidden />
                  {t('cancel')}
                </Button>
              )}
              {f.status !== 'RESOLVED' && can('fault.manage') && <DeleteButton path={`/faults/${f.id}`} listHref="/faults" />}
            </DangerActions>
            </span>
            {moreItems.length > 0 && (
              <span className="max-lg:hidden">
                <Menu>
                  <MenuTrigger asChild>
                    <Button variant="secondary" data-testid="fault-more">
                      <MoreHorizontal className="size-4" aria-hidden />
                      {tc('moreActions')}
                    </Button>
                  </MenuTrigger>
                  <MenuContent>
                    {moreItems.map((m, ix) => (
                      <span key={m.key} className="contents">
                        {m.danger && !moreItems[ix - 1]?.danger && ix > 0 && <MenuSeparator />}
                        <MenuItem danger={m.danger} icon={m.icon} onSelect={m.onSelect}>
                          {m.label}
                        </MenuItem>
                      </span>
                    ))}
                  </MenuContent>
                </Menu>
              </span>
            )}
          </div>}
        </div>
      </div>
      <DeletedBanner record={f} path={`/faults/${f.id}`} canRestore={can('fault.manage')} />
      <DeleteDialog open={deleteOpen} onOpenChange={setDeleteOpen} path={`/faults/${f.id}`} onDone={() => router.push('/faults')} />
      <LinkedRecordsBand type="fault" id={f.id} listHref="/faults" />

      <FactStrip
        items={[
          {
            label: t('strip.status'),
            value: (
              <>
                <FaultStatusBadge status={f.status} />
                <FaultFlags f={f} />
                <FaultTargetBadge f={f} />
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

      {f.trapped && f.rescuedAt && (
        <Alert tone="success">
          <RescuedNote at={f.rescuedAt} by={f.rescuedBy ? fullName(f.rescuedBy) : null} />
        </Alert>
      )}
      {f.trapped && open && !f.rescuedAt && (
        <Alert>
          <span className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4" aria-hidden />
            {t('trappedAlert', { count: f.alertCount })}
          </span>
        </Alert>
      )}
      {postponed && (
        <Alert tone="brand">
          <span data-testid="fault-postponed-alert" className="flex flex-col gap-0.5">
            <span className="flex items-center gap-2 font-medium">
              <CalendarClock className="size-4 shrink-0" aria-hidden />
              {tp('alert', { date: pfmt.long(postponed) })}
            </span>
            {f.postponeReason && <span className="ps-6 text-sm">{tp('reasonLine', { reason: f.postponeReason })}</span>}
          </span>
        </Alert>
      )}
      {postponeOpen && <PostponeDialog open onOpenChange={setPostponeOpen} faultId={f.id} current={f.postponedUntil} />}
      {f.warranty?.active && f.status !== 'CANCELLED' && (
        <Alert tone="warning">
          <span data-testid="fault-warranty" className="flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />
            {f.warranty.until ? t('warranty.alertUntil', { date: d.date(f.warranty.until) }) : t('warranty.alert')}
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

      <div className="@container">
      <div className="grid gap-6 lg:@3xl:grid-cols-[1fr_20rem]">
        <Card>
          <CardHeader icon={<Info />} title={t('info')} />
          <div className="flex flex-col gap-3 p-5 text-sm">
            <p className="text-base">{f.description || '—'}</p>
            <FaultInternalNote key={f.version} faultId={f.id} note={f.internalNote ?? ''} canEdit={can('fault.assign')} />
            <p className="text-muted">
              {t('reporter')}: {f.reporterName || '—'}
              {f.reporterPhone && (
                <a href={`tel:${f.reporterPhone}`} className="ms-2 inline-flex items-center gap-1 text-brand underline underline-offset-2" dir="ltr">
                  <Phone className="size-3.5" aria-hidden />
                  {formatPhone(f.reporterPhone)}
                </a>
              )}
            </p>
            {!!f.repeatReports?.length && (
              <div className="text-muted">
                <p className="font-medium text-ink">{t('repeatReports', { count: f.repeatReports.length })}</p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {f.repeatReports.map((r, i) => (
                    <li key={i}>
                      {r.name || '—'}
                      {r.phone && (
                        <a href={`tel:${r.phone}`} className="ms-2 text-brand" dir="ltr">
                          {formatPhone(r.phone)}
                        </a>
                      )}
                      {r.description ? ` · ${r.description}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-muted">
              {t('openedBy', { name: fullName(f.openedBy) })} · {t(`source.${f.source}`)}
            </p>
            {b.managerPhone && (
              <p className="text-muted">
                {t('manager')}: {b.managerName ?? ''}{' '}
                <a href={`tel:${b.managerPhone}`} className="text-brand underline underline-offset-2" dir="ltr">
                  {formatPhone(b.managerPhone)}
                </a>
              </p>
            )}
            {f.cancelReason && <Alert tone="warning">{t('cancelled', { reason: f.cancelReason === 'FIELD_UNDO' ? t('fieldUndo') : f.cancelReason })}</Alert>}
          </div>
        </Card>
        <Card>
          <CardHeader icon={<History />} title={t('timeline')} />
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
            {f.trapped && (
              <Step
                label={f.rescuedBy ? t('step.rescuedBy', { name: fullName(f.rescuedBy) }) : t('step.rescued')}
                time={f.rescuedAt ?? null}
                extra={f.rescuedAt ? t('step.sinceOpened', { d: dur(f.createdAt, f.rescuedAt) ?? '' }) : null}
              />
            )}
            <Step label={t('step.resolved')} time={f.resolvedAt} extra={f.resolvedAt ? t('total', { d: dur(f.createdAt, f.resolvedAt) ?? '' }) : null} />
          </ol>
          {f.qrPermission && (
            <p data-testid="qr-permission-note" className="border-t border-line px-5 py-3 text-[13px] text-muted">
              {t('qrPermissionNote', { reason: t(`qrReason.${f.qrPermission.reason}`), name: f.qrPermission.decidedBy ? fullName(f.qrPermission.decidedBy) : '—' })}
            </p>
          )}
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
      </div>
      </div>
      <RecordTasksCard refType="FAULT" refId={f.id} label={f.number} />

      {f.survey && <FaultSurveyCard survey={f.survey} />}

      {(f.partRequests ?? []).length > 0 && (
        <Card>
          <CardHeader icon={<PackageSearch />} title={tpr('office.faultCard')} />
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
      )}

      <FaultQuotesCard f={f} linkQuotes={can('quote.read')} />

      {/* Arızanın mesajları ve ofisten müşteriye SMS (20.12.2026) */}
      <FaultMessagesCard f={f} />

      {f.status === 'RESOLVED' && (
        <div className="@container">
        <div className="grid gap-6 lg:@3xl:grid-cols-2">
          <Card>
            <CardHeader icon={<ClipboardCheck />} title={t('result')} />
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
                    <MediaLink key={fid} items={f.photoFileIds.map((x, k) => ({ url: file(x), label: t('photo', { n: k + 1 }) }))} index={i}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img loading="lazy" decoding="async" src={file(fid)} alt={t('photo', { n: i + 1 })} className="aspect-square w-full rounded-lg border border-line object-cover" />
                    </MediaLink>
                  ))}
                </div>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader icon={<PenLine />} title={t('signature')} />
            <div className="flex flex-col gap-3 p-5 text-sm">
              <p>{f.managerInformed ? t('managerInformed') : t('managerNotInformed')}</p>
              {f.signatureFileId ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img loading="lazy" decoding="async" src={file(f.signatureFileId)} alt={t('signature')} className="h-32 w-full rounded-lg border border-line bg-white object-contain" />
                  <p className="font-medium">{f.signerName}</p>
                </>
              ) : (
                <Alert tone="warning">{f.managerSmsAt ? t('unsignedSms', { time: d.dateTime(f.managerSmsAt) }) : t('unsignedNoSms')}</Alert>
              )}
            </div>
          </Card>
        </div>
        </div>
      )}

      {!deleted && <FaultCancelDialog key={f.version} faultId={f.id} open={cancelOpen} onOpenChange={setCancelOpen} />}
    </div>
  );
}

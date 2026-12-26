'use client';
import { SavedViews } from '@/components/saved-views';
import { LABEL_COLORS, LABEL_STATUSES, type LabelColor, type LabelStatus } from '@artlift/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CalendarClock, CalendarPlus, CalendarX, CircleAlert, ClipboardPen, Plus, ShieldCheck, Tag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState, type ReactNode } from 'react';
import { NewAppointmentButton } from '@/components/inspections/appointment-dialogs';
import { AppointmentList, elevatorText, RecordsList, SearchBox } from '@/components/inspections/lists';
import { ColorName, LabelStatusBadge } from '@/components/inspections/badges';
import { LABEL_DOT } from '@/components/registry/label-badge';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { toast } from 'sonner';
import { FilterBar, MobileTabSelect, type FilterChip } from '@/components/ui/mobile-filters';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile, StatTileRow } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import type { InspectionPage, OverviewPage, OverviewRow } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';
import { ExportButton } from '@/components/reports/parts';
import { pickParam, useParamInUrl, useSearchInUrl } from '@/lib/url-filters';
import { LABEL_STATUS_TONE } from '@/lib/status-tones';

const TABS = ['labels', 'records', 'pending', 'appointments'] as const;
type Tab = (typeof TABS)[number];
const SHOW = ['', 'dueSoon', 'dueMonth', 'followUp', 'pendingApproval', 'noAppointment'] as const;
type Show = (typeof SHOW)[number];
/** "Göster" seçimi → sunucu süzgeci. dueSoon/dueMonth ana sayfadaki Etiket takibi'nden gelir (26.12.2026). */
const applyShow = (p: URLSearchParams, show: Show) => {
  if (show === 'dueSoon') p.set('due', 'soon');
  else if (show === 'dueMonth') p.set('due', 'month');
  else if (show) p.set(show, 'true');
};

const STATUS_ICON: Record<LabelStatus, ReactNode> = {
  VALID: <BadgeCheck />,
  DUE_SOON: <CalendarClock />,
  EXPIRED: <CalendarX />,
  NO_DATE: <CalendarPlus />,
  NONE: <Tag />,
};

/**
 * Rengi girilmiş ama geçerlilik tarihi boş etikete tek pencereden tarih girme (24.12.2026 denetim,
 * ekran-masaustu-saha-01). Etiket son onaylı denetim kaydından türediği için o kayıtta gerekçeli düzeltme yapılır.
 */
function SetValidUntilButton({ inspectionId, label }: { inspectionId: string; label: string }) {
  const t = useTranslations('inspections');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!date || busy) return;
    setBusy(true);
    try {
      const cur = await api<{ version: number }>(`/inspections/${inspectionId}`);
      await api(`/inspections/${inspectionId}/correct`, { method: 'POST', body: { validUntil: date, version: cur.version, reason: t('overview.setValidUntilReason') } });
      toast.success(t('overview.setValidUntilDone'));
      await qc.invalidateQueries({ queryKey: ['inspections'] });
      setOpen(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="secondary" size="touch" className="flex-1 sm:flex-none" onClick={() => setOpen(true)}>
        <CalendarPlus className="size-4" aria-hidden />
        {t('overview.setValidUntil')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('overview.setValidUntilTitle')}
        description={label}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button disabled={!date} loading={busy} onClick={save}>
              {tc('save')}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label={t('overview.setValidUntilTitle')} hint={t('overview.setValidUntilHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" autoFocus value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
        </form>
      </Dialog>
    </>
  );
}

function OverviewItem({ r }: { r: OverviewRow }) {
  const t = useTranslations('inspections');
  const can = useCan();
  const day = useDay();
  const e = r.elevator;
  const label = elevatorText(r);
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center">
      <div className="flex min-w-0 flex-1 gap-3.5">
      {/* Etiketin kendisi gibi renkli kutu: listede renk bir bakışta taranır (adı yanında yazılı kalır). */}
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-xl [&>svg]:size-5',
          e.labelColor === 'NONE' ? 'border border-dashed border-ink/20 bg-canvas text-muted' : cn(LABEL_DOT[e.labelColor], e.labelColor === 'YELLOW' ? 'text-night' : 'text-white', 'shadow-sm'),
        )}
      >
        <Tag />
      </span>
      <div className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {/* Etiketsizde "Yok" ile "Etiket yok" yan yana tekrar etmesin. */}
          {e.labelColor !== 'NONE' && <ColorName color={e.labelColor} className="text-sm font-medium" />}
          <LabelStatusBadge status={e.labelStatus} daysLeft={e.daysLeft} color={e.labelColor} fixDaysLeft={e.fixDaysLeft} />
          {r.pendingApproval > 0 && <Badge tone="warning">{t('overview.pending', { count: r.pendingApproval })}</Badge>}
        </span>
        <Link href={`/elevators/${e.id}`} className="mt-1 block truncate font-medium hover:underline">
          {r.building.name} – {e.name} <span className="font-mono text-xs font-normal text-muted">{e.code}</span>
        </Link>
        <span className="block truncate text-sm text-muted">
          {r.customer.name}
          {r.maintenanceTechnician ? ` · ${fullName(r.maintenanceTechnician)}` : ''}
        </span>
        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          <span>{e.labelValidUntil ? t('overview.validUntil', { date: day(e.labelValidUntil) }) : t('overview.noValidUntil')}</span>
          {r.fixDeadline && (
            <span className={cn(r.fixState === 'OVERDUE' ? 'font-medium text-danger' : r.fixState === 'SOON' && 'font-medium text-warning')}>
              {t('overview.fixDeadline', { date: day(r.fixDeadline) })}
            </span>
          )}
          {r.lastInspection && (
            <Link href={`/inspections/${r.lastInspection.id}`} className="font-mono hover:underline">
              {r.lastInspection.number}
              {r.lastInspection.openDefects > 0 ? ` · ${t('overview.openDefects', { count: r.lastInspection.openDefects })}` : ''}
            </Link>
          )}
          <span className={cn(r.nextAppointment && 'font-medium text-brand-strong')}>
            {r.nextAppointment
              ? t('overview.appointment', { date: day(r.nextAppointment.plannedOn), window: r.nextAppointment.timeWindow || '-' })
              : t('overview.noAppointment')}
          </span>
        </span>
      </div>
      </div>
      {can('inspection.manage') && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {e.labelStatus === 'NO_DATE' && r.lastInspection && <SetValidUntilButton inspectionId={r.lastInspection.id} label={label} />}
          <LinkButton href={`/inspections/new?elevator=${e.id}`} variant="secondary" className="h-11 flex-1 sm:h-9 sm:flex-none" size="sm">
            <ClipboardPen className="size-4" aria-hidden />
            {t('overview.record')}
          </LinkButton>
          {r.nextAppointment ? (
            <LinkButton href={`/inspections?tab=appointments`} variant="secondary" size="touch" className="flex-1 sm:flex-none">
              <CalendarClock className="size-4" aria-hidden />
              {t('overview.appointmentLink')}
            </LinkButton>
          ) : (
            <NewAppointmentButton elevator={{ id: e.id, label, district: r.building.district }} className="h-11 flex-1 sm:h-9 sm:flex-none" />
          )}
        </div>
      )}
    </li>
  );
}

function LabelsTab({ status, setStatus }: { status: LabelStatus | ''; setStatus: (s: LabelStatus | '') => void }) {
  const t = useTranslations('inspections');
  const tc = useTranslations('common');
  const params = useSearchParams();
  const [color, setColor] = useState<LabelColor | ''>(() => pickParam(params, 'color', LABEL_COLORS));
  const [technician, setTechnician] = useState(() => (/^[0-9a-f-]{36}$/i.test(params.get('technicianId') ?? '') ? params.get('technicianId')! : ''));
  const [show, setShow] = useState<Show>(() => pickParam(params, 'show', SHOW) || (params.get('followUp') === 'true' ? 'followUp' : ''));
  // Süzgeçler adreste durur: kayıtlı görünüm (urun-33) ve kayıttan geri dönüş. Eski `followUp=true` bağlantısı `show`a çevrilir.
  useParamInUrl('color', color, '');
  useParamInUrl('technicianId', technician, '');
  useParamInUrl('show', show, '');
  useParamInUrl('followUp', '', '');
  const [q, setQ] = useSearchInUrl();
  const query = useDeferredValue(q.trim());
  const can = useCan();
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: can('elevator.read') });
  const list = useInfiniteQuery({
    queryKey: ['inspections', 'overview', status, color, technician, show, query],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '100' });
      if (status) p.set('status', status);
      if (color) p.set('color', color);
      if (technician) p.set('technicianId', technician);
      applyShow(p, show);
      if (query) p.set('q', query);
      if (pageParam) p.set('cursor', pageParam);
      return api<OverviewPage>(`/inspections/overview?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const counts = list.data?.pages[0]?.counts;
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <StatTileRow className="border-b border-line p-3 sm:grid-cols-2 lg:grid-cols-5">
        {LABEL_STATUSES.map((s) => (
          <StatTile
            key={s}
            icon={STATUS_ICON[s]}
            tone={LABEL_STATUS_TONE[s]}
            alert={s === 'EXPIRED' && !!counts?.EXPIRED}
            label={t(`labelStatus.${s}`)}
            value={counts ? counts[s] : '…'}
            pressed={status === s}
            onClick={() => setStatus(status === s ? '' : s)}
          />
        ))}
      </StatTileRow>
      <FilterBar
        desktop={
          <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Select aria-label={t('filter.color')} value={color} onChange={(e) => setColor(e.target.value as LabelColor | '')} className="sm:w-auto sm:min-w-36">
              <option value="">{t('filter.allColors')}</option>
              {LABEL_COLORS.map((c) => (
                <option key={c} value={c}>
                  {t(`labelColor.${c}`)}
                </option>
              ))}
            </Select>
            <Select aria-label={t('filter.show')} value={show} onChange={(e) => setShow(e.target.value as Show)} className="sm:w-auto sm:min-w-44">
              {SHOW.map((s) => (
                <option key={s} value={s}>
                  {t(`filter.show_${s || 'all'}`)}
                </option>
              ))}
            </Select>
            {(staff.data?.length ?? 0) > 0 && (
              <Select aria-label={t('filter.technician')} value={technician} onChange={(e) => setTechnician(e.target.value)} className="sm:w-auto sm:max-w-60 sm:min-w-40">
                <option value="">{t('filter.allTechnicians')}</option>
                {staff.data!.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
            )}
            <SearchBox value={q} onChange={setQ} label={t('filter.search')} />
            <ExportButton
              reportKey="labels"
              query={() => {
                const p = new URLSearchParams();
                if (status) p.set('status', status);
                if (color) p.set('color', color);
                if (technician) p.set('technicianId', technician);
                applyShow(p, show);
                if (query) p.set('q', query);
                return p;
              }}
            />
          </div>
        }
        search={{ value: q, onChange: setQ, placeholder: t('filter.search') }}
        chips={[
          ...(color ? [{ key: 'color', label: `${t('filter.color')}: ${t(`labelColor.${color}`)}`, onRemove: () => setColor('') }] : []),
          ...(show ? [{ key: 'show', label: t(`filter.show_${show}`), onRemove: () => setShow('') }] : []),
          ...(technician
            ? [{ key: 'tech', label: `${t('filter.technician')}: ${(() => { const x = staff.data?.find((s) => s.id === technician); return x ? fullName(x) : '…'; })()}`, onRemove: () => setTechnician('') }]
            : []),
        ] satisfies FilterChip[]}
        onClear={() => {
          setColor('');
          setShow('');
          setTechnician('');
        }}
      >
        <Field label={t('filter.color')}>
          {(id) => (
            <Select id={id} value={color} onChange={(e) => setColor(e.target.value as LabelColor | '')} className="h-11">
              <option value="">{t('filter.allColors')}</option>
              {LABEL_COLORS.map((c) => (
                <option key={c} value={c}>
                  {t(`labelColor.${c}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('filter.show')}>
          {(id) => (
            <Select id={id} value={show} onChange={(e) => setShow(e.target.value as Show)} className="h-11">
              {SHOW.map((s) => (
                <option key={s} value={s}>
                  {t(`filter.show_${s || 'all'}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {(staff.data?.length ?? 0) > 0 && (
          <Field label={t('filter.technician')}>
            {(id) => (
              <Select id={id} value={technician} onChange={(e) => setTechnician(e.target.value)} className="h-11">
                <option value="">{t('filter.allTechnicians')}</option>
                {staff.data!.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <ExportButton
          reportKey="labels"
          query={() => {
            const p = new URLSearchParams();
            if (status) p.set('status', status);
            if (color) p.set('color', color);
            if (technician) p.set('technicianId', technician);
            applyShow(p, show);
            if (query) p.set('q', query);
            return p;
          }}
        />
      </FilterBar>
      {list.isLoading ? (
        <div className="flex flex-col gap-3 p-4">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={<ShieldCheck className="size-8" />} title={t('overview.empty')} />
      ) : (
        <>
          <ul className="divide-y divide-line" aria-label={t('tab.labels')}>
            {rows.map((r) => (
              <OverviewItem key={r.elevator.id} r={r} />
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="border-t border-line p-3 text-center">
              <Button variant="ghost" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                {tc('loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function AppointmentsTab() {
  const t = useTranslations('inspections');
  const can = useCan();
  const [status, setStatus] = useState('active');
  return (
    <>
      <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:items-center">
        <Select aria-label={t('filter.appointmentStatus')} value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-auto sm:min-w-44">
          <option value="active">{t('filter.activeAppointments')}</option>
          <option value="DONE">{t('appointmentStatus.DONE')}</option>
          <option value="CANCELLED">{t('appointmentStatus.CANCELLED')}</option>
          <option value="">{t('filter.allAppointments')}</option>
        </Select>
        <p className="text-sm text-muted">{t('appointment.listHint')}</p>
      </div>
      <AppointmentList status={status} manage={can('inspection.manage')} />
    </>
  );
}

function InspectionsPage() {
  const t = useTranslations('inspections');
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'labels';
  // Raporlar menüsü ve panel "?status=EXPIRED" ile de açar.
  const rawStatus = params.get('labelStatus') ?? params.get('status') ?? '';
  const labelStatus = (LABEL_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as LabelStatus) : '';
  const pending = useQuery({
    queryKey: ['inspections', 'pending-count'],
    queryFn: () => api<InspectionPage>('/inspections?status=PENDING_APPROVAL&limit=1'),
  });
  const pendingCount = pending.data?.counts.pendingApproval ?? 0;
  const go = (next: { tab?: Tab; labelStatus?: LabelStatus | '' }) => {
    const p = new URLSearchParams();
    const nt = next.tab ?? tab;
    if (nt !== 'labels') p.set('tab', nt);
    const ls = next.labelStatus ?? (nt === 'labels' ? labelStatus : '');
    if (nt === 'labels' && ls) p.set('labelStatus', ls);
    // Aynı sekmede kalınırsa arama kutusu adreste korunur; sekme değişince yeni sekme boş aramayla açılır.
    const cur = new URLSearchParams(window.location.search);
    if (nt === tab)
      for (const k of ['q', 'color', 'technicianId', 'show']) {
        const v = cur.get(k);
        if (v) p.set(k, v);
      }
    router.replace(`/inspections${p.size ? `?${p}` : ''}`, { scroll: false });
  };
  return (
    <div>
      <PageHeader
        icon={<ShieldCheck />}
        title={t('title')}
        description={t('description')}
        actions={
          can('inspection.manage') && (
            <LinkButton href="/inspections/new">
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </LinkButton>
          )
        }
      />
      <SavedViews path="/inspections" />
      {pendingCount > 0 && tab !== 'pending' && (
        <button
          type="button"
          onClick={() => go({ tab: 'pending' })}
          className="mb-4 flex w-full items-center gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-start text-sm font-medium text-warning"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          {t('pendingBanner', { count: pendingCount })}
        </button>
      )}
      <Card>
        <div className="border-b border-line p-3 max-lg:hidden">
          <div role="tablist" aria-label={t('tabs')} className="-mx-1 flex gap-1 overflow-x-auto px-1">
            {TABS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => go({ tab: k })}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap',
                  tab === k ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink',
                )}
              >
                {t(`tab.${k}`)}
                {k === 'pending' && pendingCount > 0 && <span className="rounded-full bg-warning-soft px-1.5 text-xs text-warning tabular-nums">{pendingCount}</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="border-b border-line p-3 lg:hidden">
          <MobileTabSelect
            label={t('tabs')}
            value={tab}
            onChange={(k) => go({ tab: k })}
            className="w-full max-w-none"
            tabs={TABS.map((k) => ({ key: k, label: t(`tab.${k}`), count: k === 'pending' && pendingCount > 0 ? pendingCount : null }))}
          />
        </div>
        {tab === 'labels' && <LabelsTab status={labelStatus} setStatus={(s) => go({ labelStatus: s })} />}
        {tab === 'records' && <RecordsList />}
        {tab === 'pending' && <RecordsList pendingOnly />}
        {tab === 'appointments' && <AppointmentsTab />}
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <InspectionsPage />
    </Suspense>
  );
}

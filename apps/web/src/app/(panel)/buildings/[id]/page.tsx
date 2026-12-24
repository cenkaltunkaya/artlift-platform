'use client';
import { InviteCard } from '@/components/portal/invite-card';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, ChevronRight, MapPinOff, Navigation, Pencil, Plus, QrCode, Building2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ArchiveButton } from '@/components/registry/archive-button';
import { BackLink } from '@/components/registry/back-link';
import { BuildingForm, buildingToForm } from '@/components/registry/building-form';
import { LabelBadge } from '@/components/registry/label-badge';
import { RescueTrainingCard } from '@/components/registry/rescue-training-card';
import { directionsUrl } from '@/components/registry/location-picker';
import { EditRecordDialog, RecordInfoCard } from '@/components/registry/record-info';
import { AccordionGroup, AccordionItem, useWideScreen } from '@/components/ui/accordion';
import { Button, buttonClass, LinkButton, DangerActions } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton, HeaderIcon } from '@/components/ui/misc';
import { api, ApiError, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { setLabelIds } from '@/lib/labels';
import { useCan } from '@/lib/session';
import type { Building, Elevator, Page } from '@/lib/types';

export default function BuildingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('buildings');
  const te = useTranslations('elevators');
  const tm = useTranslations('map');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  // 24.12.2026 denetim (ekran-masaustu-saha-09): geniş ekranda bilgi okunur, form ayrı pencerede; telefonda form sayfada.
  const wide = useWideScreen();
  const [editing, setEditing] = useState(false);
  const errorText = useErrorText();
  const router = useRouter();
  const tl = useTranslations('firstLocation');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const key = ['building', id];
  const building = useQuery({ queryKey: key, queryFn: () => api<Building>(`/buildings/${id}`) });
  const elevators = useQuery({
    queryKey: ['elevators', 'of', id],
    queryFn: () => api<Page<Elevator>>(`/elevators?buildingId=${id}&archived=all&limit=200`),
  });

  if (building.isLoading) return <Skeleton className="h-64" />;
  if (building.error || !building.data) return <EmptyState title={t('notFound')} />;
  const b = building.data;
  const archived = !!b.archivedAt;
  const active = elevators.data?.items.filter((e) => !e.archivedAt) ?? [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['buildings'] });
    void qc.invalidateQueries({ queryKey: ['elevators'] });
    void qc.invalidateQueries({ queryKey: ['customer', b.customerId] });
  };

  const canEdit = can('building.update') && !archived;
  const form = (
    <BuildingForm
      key={b.version}
      disabled={archived || !can('building.update')}
      defaultValues={buildingToForm(b)}
      submitLabel={tc('save')}
      onSubmit={async (v) => {
        try {
          const next = await patch<Building>(`/buildings/${id}`, { ...v, version: b.version });
          qc.setQueryData(key, next);
          void qc.invalidateQueries({ queryKey: ['buildings'] });
          setEditing(false);
          toast.success(tc('saved'));
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
            toast.error(errorText(e));
            void building.refetch();
            return;
          }
          throw e;
        }
      }}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={`/customers/${b.customerId}`}>{b.customer.name}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon>
              <Building2 />
            </HeaderIcon>
            <h1 className="flex flex-wrap items-center gap-2 title-record">
              {b.name}
              {archived && <Badge>{tc('archived')}</Badge>}
            </h1>
            <p className="mt-1 text-sm text-muted">
              {[b.region, b.address].filter(Boolean).join(' · ')}
              {b.managerName && ` · ${b.managerName}`}
              {b.managerPhone && <span className="ltr-nums"> · {formatPhone(b.managerPhone)}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('building.update') && !archived && (
              <Button variant="secondary" className="hidden lg:inline-flex" data-testid="record-edit" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden />
                {tc('edit')}
              </Button>
            )}
            {b.latitude !== null && b.longitude !== null && (
              <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary' })}>
                <Navigation className="size-4" aria-hidden />
                {tm('directions')}
              </a>
            )}
            {/* 19.12.2026: "Konumu sıfırla" — bir sonraki saha işleminde personelden konumu yeniden kaydetmesi istenir. */}
            {b.latitude !== null && b.longitude !== null && can('building.update') && !archived && (
              <Button variant="secondary" onClick={() => setResetOpen(true)} data-testid="building-location-reset">
                <MapPinOff className="size-4" aria-hidden />
                {tl('reset')}
              </Button>
            )}
            {/* Aşama 13: bina yöneticisine aylık bakım özeti (önizleme, PDF, e-posta) */}
            {can('report.read') && can('maintenance.read') && !archived && (
              <LinkButton href={`/reports/monthly-summary?buildingId=${id}`} variant="secondary">
                <CalendarCheck className="size-4" aria-hidden />
                {t('monthlySummary')}
              </LinkButton>
            )}
            {can('building.archive') && (
              <DangerActions>
                <ArchiveButton
                  path={`/buildings/${id}`}
                  archived={archived}
                  title={t('archiveTitle')}
                  text={t('archiveText', { count: active.length })}
                  doneArchive={t('archived')}
                  doneRestore={t('restored')}
                  onDone={refresh}
                />
              </DangerActions>
            )}
          </div>
        </div>
      </div>
      {archived && <Alert tone="warning">{tc('archivedBanner')}</Alert>}
      <Dialog
        open={resetOpen}
        onOpenChange={(o) => !resetting && setResetOpen(o)}
        tone="danger"
        icon={<MapPinOff />}
        title={tl('resetTitle')}
        description={tl('resetText')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)} disabled={resetting}>
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={resetting}
              onClick={async () => {
                setResetting(true);
                try {
                  await post(`/buildings/${id}/location/reset`, {});
                  toast.success(tl('resetDone'));
                  setResetOpen(false);
                  refresh();
                } catch (e) {
                  toast.error(errorText(e));
                } finally {
                  setResetting(false);
                }
              }}
            >
              {tl('resetConfirm')}
            </Button>
          </>
        }
      />

      {/* Telefonda tek açık akordeon (Cenk 19.12); geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly defaultOpen="elevators">
      <AccordionItem id="elevators">
      <Card>
        <CardHeader
          title={t('elevators')}
          summary={elevators.data ? t('elevatorCount', { count: elevators.data.items.length }) : undefined}
          actions={
            <>
              {can('elevator.print_label') && active.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setLabelIds(active.map((e) => e.id));
                    router.push('/elevators/labels');
                  }}
                >
                  <QrCode className="size-4" aria-hidden />
                  {te('printLabels')}
                </Button>
              )}
              {can('elevator.create') && !archived && (
                <LinkButton href={`/elevators/new?building=${id}`} size="sm" variant="secondary">
                  <Plus className="size-4" aria-hidden />
                  {t('addElevator')}
                </LinkButton>
              )}
            </>
          }
        />
        {elevators.data?.items.length ? (
          <ul className="divide-y divide-line">
            {elevators.data.items.map((e) => (
              <li key={e.id}>
                <Link href={`/elevators/${e.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-canvas/60">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {e.name}
                      {e.archivedAt && <Badge>{tc('archived')}</Badge>}
                    </span>
                    <span className="block text-sm text-muted">
                      <span className="font-mono text-[13px]">{e.code}</span> · {te(`type.${e.type}`)}
                      {e.identityNo ? ` · ${e.identityNo}` : ''}
                    </span>
                  </span>
                  <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
                  <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t('elevatorsEmpty')} />
        )}
      </Card>
      </AccordionItem>

      {wide ? (
        <RecordInfoCard
          onEdit={canEdit ? () => setEditing(true) : undefined}
          items={[
            { label: t('form.region'), value: b.region },
            { label: t('form.address'), value: [b.address, b.district, b.city].filter(Boolean).join(', '), wide: true },
            { label: t('form.managerName'), value: b.managerName },
            { label: t('form.managerPhone'), value: b.managerPhone && <span className="ltr-nums">{formatPhone(b.managerPhone)}</span> },
            { label: t('form.managerEmail'), value: b.managerEmail },
            { label: tc('notes'), value: b.notes, wide: true },
          ]}
        />
      ) : (
        <Card>{!editing && form}</Card>
      )}
      <AccordionItem id="rescue-training">
        <RescueTrainingCard buildingId={id} canEdit={can('building.update') && !archived} />
      </AccordionItem>
      <AccordionItem id="invite">
        <InviteCard scopeType="BUILDING" scopeId={id} />
      </AccordionItem>
      </AccordionGroup>
      <EditRecordDialog open={editing} onClose={() => setEditing(false)} title={tc('recordInfoEdit')}>
        {form}
      </EditRecordDialog>
    </div>
  );
}

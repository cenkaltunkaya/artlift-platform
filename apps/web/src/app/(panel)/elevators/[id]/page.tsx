'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WARRANTY_NOTICE_DAYS } from '@artlift/shared';
import { Building2, Navigation, Pencil, QrCode, ShieldCheck } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { RunStateBadge } from '@/components/faults/badges';
import { FaultHistoryCard } from '@/components/faults/history-card';
import { MaintenanceHistoryCard } from '@/components/maintenance/history-card';
import { ElevatorContractCard, QuotesCard } from '@/components/quotes/related-cards';
import { ArchiveButton } from '@/components/registry/archive-button';
import { BackLink } from '@/components/registry/back-link';
import { ElevatorForm, elevatorToForm } from '@/components/registry/elevator-form';
import { LabelBadge } from '@/components/registry/label-badge';
import { directionsUrl } from '@/components/registry/location-picker';
import { EditRecordDialog, RecordInfoCard } from '@/components/registry/record-info';
import { PartWarrantyCard } from '@/components/registry/part-warranty-card';
import { AccordionGroup, AccordionItem, useWideScreen } from '@/components/ui/accordion';
import { Button, buttonClass, LinkButton, DangerActions } from '@/components/ui/button';
import { Alert, Badge, Card, EmptyState, FactStrip, Skeleton, HeaderIcon } from '@/components/ui/misc';
import { ElevatorWorkBadge } from '@/components/work-orders/badges';
import { ElevatorWorkOrdersCard } from '@/components/work-orders/elevator-card';
import { ElevatorInspectionCard } from '@/components/inspections/elevator-card';
import { api, ApiError, patch } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { setLabelIds } from '@/lib/labels';
import { useCan } from '@/lib/session';
import { useDay } from '@/lib/quotes';
import type { Elevator } from '@/lib/types';

export default function ElevatorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('elevators');
  const tm = useTranslations('map');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const day = useDay();
  // 24.12.2026 denetim (ekran-masaustu-saha-09): geniş ekranda kart yalnız bilgi gösterir (özet, geçmiş, bilgiler);
  // düzenleme formu "Düzenle" ile ayrı pencerede açılır. Telefonda form sayfada kalır.
  const wide = useWideScreen();
  const [editing, setEditing] = useState(false);
  const tw = useTranslations('workOrders');

  const key = ['elevator', id];
  const elevator = useQuery({ queryKey: key, queryFn: () => api<Elevator>(`/elevators/${id}`) });
  if (elevator.isLoading) return <Skeleton className="h-64" />;
  if (elevator.error || !elevator.data) return <EmptyState title={t('notFound')} action={<Link href="/elevators" className="text-brand hover:underline">{t('title')}</Link>} />;
  const e = elevator.data;
  const archived = !!e.archivedAt;
  const b = e.building;
  const qrUrl = typeof window === 'undefined' ? '' : `${window.location.origin}/q/${e.code}`;

  const canEdit = can('elevator.update') && !archived;
  const form = (
    <ElevatorForm
      key={e.version}
      excludeId={e.id}
      disabled={archived || !can('elevator.update')}
      defaultValues={elevatorToForm(e)}
      submitLabel={tc('save')}
      onSubmit={async (v) => {
        try {
          const next = await patch<Elevator>(`/elevators/${id}`, { ...v, version: e.version });
          qc.setQueryData(key, next);
          void qc.invalidateQueries({ queryKey: ['elevators'] });
          setEditing(false);
          toast.success(tc('saved'));
        } catch (err) {
          if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
            toast.error(errorText(err));
            void elevator.refetch();
            return;
          }
          throw err;
        }
      }}
    />
  );
  const sideColumn = (
    <div className="flex flex-col gap-6">
        {can('contract.read') && <ElevatorContractCard elevatorId={e.id} customerId={b.customer.id} buildingId={b.id} />}
        <Card className="h-fit p-5">
          <p className="text-sm font-medium">{t('code')}</p>
          <p className="mt-1 font-mono text-lg font-semibold">{e.code}</p>
          <p className="mt-1 text-[13px] text-muted">{t('codeHint')}</p>
          {qrUrl && (
            <div className="mt-4 flex justify-center rounded-lg border border-line bg-white p-3">
              <QRCodeSVG value={qrUrl} size={160} level="M" marginSize={0} title={e.code} />
            </div>
          )}
          {can('elevator.print_label') && (
            <Button
              variant="secondary"
              className="mt-4 w-full"
              onClick={() => {
                setLabelIds([e.id]);
                router.push('/elevators/labels');
              }}
            >
              <QrCode className="size-4" aria-hidden />
              {t('printLabels')}
            </Button>
          )}
        </Card>
    </div>
  );
  const formBlock = (
    <div className="grid gap-6">
      <Card>{!editing && form}</Card>
      {sideColumn}
    </div>
  );
  const infoBlock = (
    <div className="@container">
      <div className="grid gap-6 lg:@3xl:grid-cols-[minmax(0,1fr)_260px]">
        <RecordInfoCard
          onEdit={canEdit ? () => setEditing(true) : undefined}
          items={[
            { label: t('type._label'), value: t(`type.${e.type}`) },
            { label: t('form.identityNo'), value: e.identityNo },
            { label: t('form.brand'), value: e.brand },
            { label: t('form.installYear'), value: e.installYear },
            { label: t('form.installerCompany'), value: e.installerCompany },
            { label: t('form.driveType'), value: e.driveType && tw(`driveType.${e.driveType}`) },
            { label: t('form.capacityKg'), value: e.capacityKg },
            { label: t('form.stopCount'), value: e.stopCount },
            { label: t('warranty._label'), value: e.warrantyStatus !== 'UNKNOWN' && t(`warranty.${e.warrantyStatus}`) },
            { label: t('form.warrantyUntil'), value: e.warrantyUntil && day(e.warrantyUntil) },
            { label: t('form.handoverDate'), value: e.handoverDate && day(e.handoverDate) },
            { label: tc('notes'), value: e.notes, wide: true },
          ]}
        />
        {sideColumn}
      </div>
    </div>
  );
  const historyBlock = (
    <>
      {(can('inspection.read') || can('inspection.manage')) && (
        <AccordionItem id="inspections">
          <ElevatorInspectionCard elevator={e} />
        </AccordionItem>
      )}
      {can('workorder.read') && (
        <AccordionItem id="work-orders">
          <ElevatorWorkOrdersCard elevator={e} />
        </AccordionItem>
      )}
      <AccordionItem id="part-warranties">
        <PartWarrantyCard elevatorId={e.id} />
      </AccordionItem>
      {can('fault.read') && (
        <AccordionItem id="faults">
          <FaultHistoryCard elevatorId={e.id} />
        </AccordionItem>
      )}
      {can('maintenance.read') && (
        <AccordionItem id="maintenance">
          <MaintenanceHistoryCard elevatorId={e.id} />
        </AccordionItem>
      )}
      {can('quote.read') && (
        <AccordionItem id="quotes">
          <QuotesCard elevatorId={e.id} newHref={`/quotes/new?customer=${b.customer.id}&building=${b.id}&elevator=${e.id}&type=REPAIR`} />
        </AccordionItem>
      )}
    </>
  );
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={`/buildings/${b.id}`}>{b.name}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon>
              <ElevatorIcon />
            </HeaderIcon>
            <h1 className="flex flex-wrap items-center gap-2 title-record">
              {e.name}
              {archived && <Badge>{tc('archived')}</Badge>}
              {e.lifecycle === 'INSTALLING' && <ElevatorWorkBadge status="INSTALLING" />}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <span className="font-mono">{e.code}</span>·<span>{t(`type.${e.type}`)}</span>·<LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
              <RunStateBadge state={e.runState} />
            </p>
            <Link href={`/buildings/${b.id}`} className="mt-1 inline-flex items-center gap-1.5 text-sm text-brand hover:underline">
              <Building2 className="size-4" aria-hidden />
              {b.customer.name === b.name ? b.name : `${b.name} · ${b.customer.name}`}
            </Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {wide && canEdit && (
              <Button variant="secondary" data-testid="elevator-edit" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden />
                {tc('edit')}
              </Button>
            )}
            {can('fault.open') && !archived && (
              <LinkButton href={`/faults/new?elevator=${e.id}`} variant="secondary">{t('openFault')}</LinkButton>
            )}
            {b.latitude !== null && b.longitude !== null && (
              <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary' })}>
                <Navigation className="size-4" aria-hidden />
                {tm('directions')}
              </a>
            )}
            {can('elevator.archive') && (
              <DangerActions>
                <ArchiveButton
                  path={`/elevators/${id}`}
                  archived={archived}
                  title={t('archiveTitle')}
                  text={t('archiveText')}
                  doneArchive={t('archived')}
                  doneRestore={t('restored')}
                  onDone={() => {
                    void qc.invalidateQueries({ queryKey: key });
                    void qc.invalidateQueries({ queryKey: ['elevators'] });
                  }}
                />
              </DangerActions>
            )}
          </div>
        </div>
      </div>
      {archived && <Alert tone="warning">{tc('archivedBanner')}</Alert>}
      {e.lifecycle === 'INSTALLING' && <Alert tone="brand">{t('installingInfo')}</Alert>}
      {/* Ar-Ge tur 11: garanti takibi — garantideyken bilgi, bitişe 60 gün kala bakım sözleşmesi önerisi */}
      {!archived && e.warranty?.active && e.warranty.until && (
        <Alert tone={e.warranty.daysLeft !== null && e.warranty.daysLeft <= WARRANTY_NOTICE_DAYS ? 'warning' : 'brand'}>
          <span data-testid="elevator-warranty" className="flex flex-wrap items-center gap-x-2">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />
            {t('warrantyInfo', { date: day(e.warranty.until), days: e.warranty.daysLeft ?? 0 })}
            {e.warranty.daysLeft !== null && e.warranty.daysLeft <= WARRANTY_NOTICE_DAYS && can('quote.create') && (
              <Link href={`/quotes/new?customer=${b.customer.id}&building=${b.id}&elevator=${e.id}&type=MAINTENANCE`} className="font-medium underline">
                {t('warrantyOfferContract')}
              </Link>
            )}
          </span>
        </Alert>
      )}

      {/* Telefonda form bölümleri ve alttaki kartlar tek açık akordeon (Cenk 19.12); geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly defaultOpen="el-identity">
      {wide && (
        <FactStrip
          items={[
            { label: t('summary.status'), value: <RunStateBadge state={e.runState} /> },
            { label: t('summary.label'), value: <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} /> },
            {
              label: t('summary.maintenance'),
              value: (
                <>
                  {e.maintenanceTechnician ? fullName(e.maintenanceTechnician) : <span className="text-muted">{t('summary.unassigned')}</span>}
                  {e.maintenanceDay ? <span className="font-normal text-muted">· {t('summary.dayOfMonth', { day: e.maintenanceDay })}</span> : null}
                </>
              ),
            },
            { label: t('summary.fault'), value: e.faultTechnician ? fullName(e.faultTechnician) : <span className="text-muted">{t('summary.unassigned')}</span> },
          ]}
        />
      )}
      {wide ? historyBlock : formBlock}
      {wide ? infoBlock : historyBlock}
      </AccordionGroup>
      <EditRecordDialog open={editing} onClose={() => setEditing(false)} title={t('editInfo')}>
        {form}
      </EditRecordDialog>
    </div>
  );
}

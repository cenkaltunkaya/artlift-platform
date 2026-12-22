'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use } from 'react';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { AppointmentActions } from '@/components/inspections/appointment-dialogs';
import { AppointmentStatusBadge } from '@/components/inspections/badges';
import { BackLink } from '@/components/registry/back-link';
import { Alert, Card, CardHeader, EmptyState, FactStrip, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import type { Appointment } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/**
 * Denetim randevusu ayrıntısı (22.12.2026, "Sil" eksikleri): tarih, kuruluş, teknisyen, durum; düzenle/ertele/iptal
 * menüsü, "Sil" ve silinmiş randevuda "Bu kayıt silindi" bandıyla "Geri getir".
 */
export default function AppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('inspections');
  const ta = useTranslations('inspections.appointmentPage');
  const can = useCan();
  const day = useDay();
  const q = useQuery({ queryKey: ['inspections', 'appointment', id], queryFn: () => api<Appointment & DeletedFields>(`/inspections/appointments/${id}`) });
  if (q.isLoading) return <Skeleton className="h-80" />;
  if (!q.data) return <EmptyState title={ta('notFound')} action={<Link href="/inspections" className="text-brand hover:underline">{ta('back')}</Link>} />;
  const a = q.data;
  const deleted = Boolean(a.deletedAt);
  const manage = can('inspection.manage');
  const label = `${a.elevator.code} · ${a.elevator.name}`;
  const canDelete = manage && !deleted && a.status !== 'DONE';
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/inspections">{ta('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4">
            <HeaderIcon>
              <CalendarClock />
            </HeaderIcon>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
                <span>{ta('title', { date: a.plannedOn ? day(a.plannedOn) : '—' })}</span>
                <AppointmentStatusBadge status={a.status} />
              </h1>
              <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-muted">
                <Link href={`/elevators/${a.elevator.id}`} className="text-brand hover:underline">
                  {label}
                </Link>
                <span>·</span>
                <Link href={`/buildings/${a.building.id}`} className="hover:underline">
                  {a.building.name}
                </Link>
                <span>·</span>
                <Link href={`/customers/${a.customer.id}`} className="hover:underline">
                  {a.customer.name}
                </Link>
              </p>
            </div>
          </div>
          {!deleted && manage && (
            <div className="flex flex-wrap items-center gap-2">
              {(a.status === 'PLANNED' || a.status === 'POSTPONED') && <AppointmentActions appointment={a} elevatorLabel={label} />}
              {canDelete && <DeleteButton path={`/inspections/appointments/${id}`} listHref="/inspections" />}
            </div>
          )}
        </div>
      </div>

      <DeletedBanner record={a} path={`/inspections/appointments/${id}`} canRestore={manage} />
      {a.status === 'CANCELLED' && a.cancelReason && <Alert tone="warning">{ta('cancelled', { reason: a.cancelReason })}</Alert>}

      <FactStrip
        items={[
          { label: t('appointment.plannedOn'), value: a.plannedOn ? day(a.plannedOn) : '—' },
          { label: t('appointment.timeWindow'), value: a.timeWindow || '—' },
          { label: t('appointment.body'), value: a.bodyName || '—' },
          { label: t('appointment.technician'), value: a.technician ? fullName(a.technician) : t('appointment.noTechnician') },
        ]}
      />

      {(a.note || a.postponedFrom || a.inspection) && (
        <Card>
          <CardHeader title={ta('details')} />
          <div className="flex flex-col gap-2 px-5 py-4 text-sm">
            {a.postponedFrom && <p className="text-warning">{t('appointment.postponedFrom', { date: day(a.postponedFrom) })}</p>}
            {a.note && <p className="whitespace-pre-line">{a.note}</p>}
            {a.inspection && (
              <p>
                {ta('inspection')}{' '}
                <Link href={`/inspections/${a.inspection.id}`} className="font-mono text-brand hover:underline">
                  {a.inspection.number}
                </Link>
              </p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

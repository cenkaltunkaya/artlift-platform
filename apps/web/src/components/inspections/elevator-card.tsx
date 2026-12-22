'use client';
import { defectLabel, labelStatus } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ClipboardPen, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { LinkButton } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { api } from '@/lib/api';
import { useInspectionSettings, type Appointment } from '@/lib/inspections';
import { todayIso, useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Elevator } from '@/lib/types';
import { AppointmentActions, NewAppointmentButton } from './appointment-dialogs';
import { AppointmentStatusBadge, ColorName, LabelStatusBadge } from './badges';
import { RecordsList } from './lists';

/**
 * Asansör kartında periyodik kontrol: etiket en son onaylı denetim kaydından gelir (elle değiştirilmez).
 * Durum, sıradaki randevu ve son kayıtlar; ofis buradan kayıt girer ve randevu verir.
 */
export function ElevatorInspectionCard({ elevator }: { elevator: Elevator }) {
  const t = useTranslations('inspections.elevatorCard');
  const day = useDay();
  const can = useCan();
  const manage = can('inspection.manage');
  const settings = useInspectionSettings();
  const due = settings.data ? Math.max(...settings.data.reminderDays) : 60;
  const s = labelStatus(elevator.labelColor, elevator.labelValidUntil, todayIso(), due);
  // Sarı/kırmızıda kusur giderme son tarihi (en son onaylı kayıttan) ve kalan gün.
  const defect = defectLabel(elevator.labelColor, elevator.labelFixDeadline ?? null, todayIso());
  const appts = useQuery({
    queryKey: ['inspections', 'appointments', 'active', elevator.id],
    queryFn: () => api<Appointment[]>(`/inspections/appointments?status=active&elevatorId=${elevator.id}`),
  });
  const next = appts.data?.[0] ?? null;
  const label = `${elevator.building.name} – ${elevator.name} (${elevator.code})`;
  const archived = !!elevator.archivedAt;
  return (
    <Card>
      <CardHeader
        icon={<ShieldCheck />}
        title={t('title')}
        description={t('hint')}
        actions={
          manage &&
          !archived && (
            <LinkButton href={`/inspections/new?elevator=${elevator.id}`} size="sm">
              <ClipboardPen className="size-4" aria-hidden />
              {t('add')}
            </LinkButton>
          )
        }
      />
      <dl className={cn('grid gap-4 px-5 py-4 text-sm sm:grid-cols-4', defect && 'sm:grid-cols-3 lg:grid-cols-5')}>
        <div>
          <dt className="text-muted">{t('color')}</dt>
          <dd className="mt-0.5 font-medium">
            <ColorName color={elevator.labelColor} />
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t('status')}</dt>
          <dd className="mt-0.5">
            <LabelStatusBadge status={s.status} daysLeft={s.daysLeft} color={elevator.labelColor} fixDaysLeft={defect?.daysLeft} />
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t('validUntil')}</dt>
          <dd className="mt-0.5">{day(elevator.labelValidUntil)}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('labelDate')}</dt>
          <dd className="mt-0.5">{day(elevator.labelDate)}</dd>
        </div>
        {defect && (
          <div>
            <dt className="text-muted">{t('fixDeadline')}</dt>
            <dd className={cn('mt-0.5', defect.daysLeft !== null && defect.daysLeft < 0 && 'font-medium text-danger')}>
              {elevator.labelFixDeadline ? day(elevator.labelFixDeadline) : t('fixDeadlineNone')}
            </dd>
          </div>
        )}
      </dl>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 text-sm">
        <span className="text-muted">{t('nextAppointment')}:</span>
        {next ? (
          <>
            <Link href={`/inspections/appointments/${next.id}`} className="font-medium text-brand hover:underline">
              {day(next.plannedOn)}
            </Link>
            {next.timeWindow && <span>{next.timeWindow}</span>}
            <AppointmentStatusBadge status={next.status} />
            {manage && <AppointmentActions appointment={next} elevatorLabel={label} />}
          </>
        ) : (
          <>
            <span>{t('noAppointment')}</span>
            {manage && !archived && <NewAppointmentButton elevator={{ id: elevator.id, label, district: elevator.building.district }} className="ms-auto h-9" />}
          </>
        )}
      </div>
      <div className="border-t border-line">
        <RecordsList elevatorId={elevator.id} limit={5} compact />
      </div>
      <div className="border-t border-line px-5 py-3 text-sm">
        <Link href={`/inspections?tab=records`} className="text-brand hover:underline">
          {t('all')}
        </Link>
      </div>
    </Card>
  );
}

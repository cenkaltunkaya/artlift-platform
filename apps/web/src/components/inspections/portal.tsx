'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { PortalInspection } from '@/lib/inspections';
import type { PortalElevatorDetail } from '@/lib/portal';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { ColorName, LabelStatusBadge } from './badges';

/**
 * Portal asansör sayfasında periyodik kontrol. Tüm müşteri rolleri etiket rengi, bitiş ve durumu görür;
 * bina yöneticisi (portal.inspection) ek olarak randevuyu ve denetim geçmişini görür.
 */
export function PortalInspectionCard({ elevator }: { elevator: PortalElevatorDetail }) {
  const t = useTranslations('inspections.portal');
  const day = useDay();
  const can = useCan();
  const history = can('portal.inspection');
  const list = useQuery({
    queryKey: ['portal', 'inspections', elevator.id],
    queryFn: () => api<PortalInspection[]>(`/portal/inspections?elevatorId=${elevator.id}`),
    enabled: history,
  });
  return (
    <Card>
      <CardHeader icon={<ShieldCheck />} title={t('title')} />
      <dl className="grid grid-cols-2 gap-4 px-5 py-4 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted">{t('color')}</dt>
          <dd className="mt-0.5 font-medium">
            <ColorName color={elevator.labelColor} />
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t('status')}</dt>
          <dd className="mt-0.5">{elevator.labelStatus ? <LabelStatusBadge status={elevator.labelStatus} /> : '—'}</dd>
        </div>
        <div>
          <dt className="text-muted">{t('validUntil')}</dt>
          <dd className="mt-0.5">{day(elevator.labelValidUntil)}</dd>
        </div>
        {'inspectionAppointment' in elevator && (
          <div>
            <dt className="text-muted">{t('appointment')}</dt>
            <dd className="mt-0.5">
              {elevator.inspectionAppointment
                ? `${day(elevator.inspectionAppointment.plannedOn)}${elevator.inspectionAppointment.timeWindow ? ` ${elevator.inspectionAppointment.timeWindow}` : ''}`
                : t('noAppointment')}
            </dd>
          </div>
        )}
      </dl>
      {history && (
        <div className="border-t border-line">
          <p className="px-5 pt-3 text-sm font-semibold">{t('history')}</p>
          {list.data?.length ? (
            <ul className="divide-y divide-line">
              {list.data.map((r) => (
                <li key={r.id}>
                  <Link href={`/portal/inspections/${r.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span className="font-medium">{day(r.inspectedOn)}</span>
                        <ColorName color={r.labelColor} />
                      </span>
                      <span className="block truncate text-[0.8125rem] text-muted">
                        {[r.number, r.bodyName, r.defects.length ? t('defects', { count: r.defects.length }) : ''].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-3 text-sm text-muted">{list.isLoading ? '…' : t('noHistory')}</p>
          )}
        </div>
      )}
    </Card>
  );
}

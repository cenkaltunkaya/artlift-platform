'use client';
import type { MaintenanceStatus } from '@artlift/shared';
import { MapPinOff, PenOff, QrCode, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import type { MaintenanceRow } from '@/lib/maintenance';

const tone: Record<MaintenanceStatus, 'neutral' | 'brand' | 'success'> = { PLANNED: 'neutral', IN_PROGRESS: 'brand', COMPLETED: 'success' };

export function MaintenanceStatusBadge({ status }: { status: MaintenanceStatus }) {
  const t = useTranslations('maintenance.status');
  return <Badge tone={tone[status]}>{t(status)}</Badge>;
}

/** Ofisin dikkat etmesi gerekenler: imzasız, QR atlandı, uzak konum, uygun olmayan madde. */
export function MaintenanceFlags({ m }: { m: Pick<MaintenanceRow, 'status' | 'signed' | 'startMethod' | 'locationStatus' | 'faultCount'> }) {
  const t = useTranslations('maintenance.flag');
  const flags: { key: string; icon: React.ReactNode; label: string }[] = [];
  if (m.status === 'COMPLETED' && !m.signed) flags.push({ key: 'u', icon: <PenOff className="size-3.5" />, label: t('UNSIGNED') });
  if (m.startMethod === 'MANUAL') flags.push({ key: 'q', icon: <QrCode className="size-3.5" />, label: t('QR_SKIPPED') });
  if (m.locationStatus === 'FAR') flags.push({ key: 'f', icon: <MapPinOff className="size-3.5" />, label: t('FAR') });
  if (m.locationStatus === 'MISSING') flags.push({ key: 'm', icon: <MapPinOff className="size-3.5" />, label: t('MISSING') });
  if (m.faultCount > 0) flags.push({ key: 'x', icon: <TriangleAlert className="size-3.5" />, label: t('faultCount', { count: m.faultCount }) });
  if (!flags.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <Badge key={f.key} tone="warning" className="gap-1">
          <span aria-hidden>{f.icon}</span>
          {f.label}
        </Badge>
      ))}
    </span>
  );
}

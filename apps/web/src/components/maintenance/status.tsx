'use client';
import type { MaintenanceStatus } from '@artlift/shared';
import { CalendarDays, MapPinOff, PenOff, QrCode, TriangleAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import type { MaintenanceRow } from '@/lib/maintenance';
import { MAINTENANCE_STATUS_TONE } from '@/lib/status-tones';


export function MaintenanceStatusBadge({ status, skipped }: { status: MaintenanceStatus; skipped?: boolean }) {
  const t = useTranslations('maintenance.status');
  // backend-saha-14: ofisin "yapılmadı" kapattığı bakım "Bekliyor" görünmesin.
  if (skipped) return <Badge tone="warning">{t('SKIPPED')}</Badge>;
  return <Badge tone={MAINTENANCE_STATUS_TONE[status]}>{t(status)}</Badge>;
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

/**
 * Teknisyen listelerinde planlanan gün: "Bugün", "12 Ara Cum" veya kırmızı "Gecikti · 10 Ara". Gün yoksa ve bakım
 * bitmişse hiçbir şey göstermez.
 */
export function PlannedChip({ m }: { m: Pick<MaintenanceRow, 'status' | 'plannedDate' | 'overdue' | 'period' | 'carriedOver'> }) {
  const t = useTranslations('maintenance.plan');
  const f = useFormatter();
  if (m.status === 'COMPLETED') return null;
  // Önceki aydan kalan bakım: günü olmasa da "Gecikti · Kasım bakımı" (saha 19.12, hata 11).
  if (m.carriedOver && !m.plannedDate)
    return (
      <Badge tone="danger">
        <CalendarDays className="size-3.5" aria-hidden />
        {t('overdue')} · {t('carriedOver', { month: f.dateTime(new Date(`${m.period}-01T00:00:00Z`), { month: 'long', timeZone: 'UTC' }) })}
      </Badge>
    );
  if (!m.plannedDate) return null;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  const label =
    m.plannedDate === today ? t('when.TODAY') : f.dateTime(new Date(`${m.plannedDate}T00:00:00Z`), { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
  return (
    <Badge tone={m.overdue ? 'danger' : m.plannedDate === today ? 'brand' : 'neutral'}>
      <CalendarDays className="size-3.5" aria-hidden />
      {m.overdue ? `${t('overdue')} · ${label}` : label}
    </Badge>
  );
}

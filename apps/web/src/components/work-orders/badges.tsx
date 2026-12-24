'use client';
import type { En81Color, HoldReason, WorkOrderPriority, WorkOrderStatus, WorkOrderType } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { EN81_DOT, WORK_ORDER_STATUS_TONE } from '@/lib/work-orders';

/** Durum; beklemedeyse sebebiyle ("Beklemede · Müşteri bekleniyor"). */
export function WorkOrderStatusBadge({
  status,
  holdReason,
}: {
  status: WorkOrderStatus;
  holdReason?: HoldReason | null;
}) {
  const t = useTranslations('workOrders');
  return (
    <Badge tone={WORK_ORDER_STATUS_TONE[status]}>
      {t(`status.${status}`)}
      {status === 'ON_HOLD' && holdReason ? ` · ${t(`hold.${holdReason}`)}` : ''}
    </Badge>
  );
}

export function WorkOrderTypeBadge({ type }: { type: WorkOrderType }) {
  const t = useTranslations('workOrders.type');
  return <Badge tone={type === 'INSTALLATION' ? 'brand' : 'neutral'}>{t(type)}</Badge>;
}

/** Öncelik rozeti (24.12.2026): Acil kırmızı, Önemli turuncu; Normal'de rozet yok. */
export function WorkOrderPriorityBadge({ priority }: { priority: WorkOrderPriority }) {
  const t = useTranslations('workOrders.priority');
  if (priority === 'NORMAL') return null;
  return (
    <Badge tone={priority === 'URGENT' ? 'danger' : 'warning'} className="font-semibold">
      {t(priority)}
    </Badge>
  );
}

/** Planlanan bitişe kalan gün: "5 gün kaldı", "bugün bitiyor", "3 gün geçti" (10 günden azsa renkli). */
export function DaysLeftBadge({ days }: { days: number | null }) {
  const t = useTranslations('workOrders.daysLeft');
  if (days === null) return null;
  return <Badge tone={days < 0 ? 'danger' : days <= 3 ? 'warning' : 'neutral'}>{days < 0 ? t('late', { days: -days }) : days === 0 ? t('today') : t('left', { days })}</Badge>;
}

/** EN 81-20 renk noktası; renk adı ekran okuyucuya da söylenir. */
export function En81Dot({ color, className }: { color: En81Color; className?: string }) {
  const t = useTranslations('workOrders.en81');
  return (
    <span
      role="img"
      aria-label={t(`legend.${color}`)}
      title={t(`legend.${color}`)}
      className={cn(
        'inline-block size-3 shrink-0 rounded-full ring-2 ring-surface',
        EN81_DOT[color],
        className,
      )}
    />
  );
}

/** Renk açıklaması: mavi hafif kusur, sarı kusurlu, kırmızı güvensiz. */
export function En81Legend() {
  const t = useTranslations('workOrders.en81');
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
      {(['BLUE', 'YELLOW', 'RED'] as const).map((c) => (
        <li key={c} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn('inline-block size-3 rounded-full', EN81_DOT[c])} />
          {t(`legend.${c}`)}
        </li>
      ))}
    </ul>
  );
}

/** Adım ilerleme çubuğu: "7 / 12 adım". */
export function StepProgress({
  done,
  total,
  className,
}: {
  done: number;
  total: number;
  className?: string;
}) {
  const t = useTranslations('workOrders');
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className={cn('flex min-w-28 items-center gap-2', className)}>
      <span
        className="h-2 flex-1 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={t('stepsProgress', { done, total })}
      >
        <span className="block h-full rounded-full bg-brand" style={{ inlineSize: `${pct}%` }} />
      </span>
      <span className="shrink-0 text-xs text-muted tabular-nums">{t('stepsShort', { done, total })}</span>
    </span>
  );
}

/** Asansörün iş durumu: montajda / revizyonda (portal ve asansör kartı). */
export function ElevatorWorkBadge({ status }: { status: 'INSTALLING' | 'REVISION' | null | undefined }) {
  const t = useTranslations('workOrders.elevatorStatus');
  if (!status) return null;
  return <Badge tone={status === 'INSTALLING' ? 'brand' : 'warning'}>{t(status)}</Badge>;
}
